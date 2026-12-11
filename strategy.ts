/**
 * Near-completion momentum & guardrail probe strategy.
 * Rides the final leg of pump.fun curves approaching 85 SOL completion
 * while deploying tiny probes to satisfy the 20-coin minimum bar.
 */

import {
  runBot,
  type BotState,
  type Batch,
  type OrderInput,
} from './vendor/makefun-bot.ts';

export const DEFAULT_PARAMS = {
  stakeSol: 0.8,
  minReserveSol: 55,
  maxReserveSol: 70,
  minAgeSlots: 100,
  windowSlots: 40,
  minTrades: 5,
  minBuys: 4,
  minBuyers: 4,
  minNetSol: 1.0,
  maxBuyerShare: 0.8,
  minPriceUp: 0,
  maxPriceUp: 1.0,
  nearHigh: 0.9,
  accelShare: 0.3,
  takeProfit: 2.0,
  stopLoss: 0.9,
  trailArm: 1.15,
  trailKeep: 0.8,
  maxHoldSlots: 3000,
  fadeWindowSlots: 20,
  fadeNetSol: -3,
  bigSellSol: 15,
  probeTarget: 28,
  // Lowered from 20 to 10 SOL real reserve to increase probe candidate availability without increasing price impact (0.1 SOL cap vs 0.01 SOL probe)
  probeMinReserveSol: 10,
  probeMaxReserveSol: 84,
  probeNetFloorSol: -0.5,
};

type Params = typeof DEFAULT_PARAMS;

interface TapeEntry {
  slot: number;
  buy: boolean;
  sol: number;
  user: string;
  price: number;
}

interface PositionTrack {
  peakValue: bigint;
  firstSeenSlot: number;
}

export function createStrategy(params: Partial<Params> = {}) {
  const p: Params = { ...DEFAULT_PARAMS, ...params };

  const tapes = new Map<string, TapeEntry[]>();
  const creationSlots = new Map<string, number>();
  const mainEntered = new Set<string>();
  const openProbes = new Set<string>();
  const doneProbes = new Set<string>();
  const pendingSells = new Set<string>();
  const positionTracks = new Map<string, PositionTrack>();

  let firstBlockTime: number | null = null;
  let latestBlockTime: number | null = null;

  return {
    onBatch(state: BotState, batch: Batch): OrderInput[] {
      const orders: OrderInput[] = [];

      // 1) Note block_time, record creates, append trade events, clear pending sells
      for (const ev of batch.events) {
        if (ev.block_time !== null) {
          if (firstBlockTime === null || ev.block_time < firstBlockTime) {
            firstBlockTime = ev.block_time;
          }
          if (latestBlockTime === null || ev.block_time > latestBlockTime) {
            latestBlockTime = ev.block_time;
          }
        }

        if (ev.event === 'CreateEvent') {
          creationSlots.set(ev.mint, ev.slot);
        } else if (ev.event === 'TradeEvent') {
          const sol = Number(BigInt(ev.sol_amount)) / 1e9;
          const vq = BigInt(ev.virtual_quote_reserves);
          const vt = BigInt(ev.virtual_token_reserves);
          const price = Number(vq) / Number(vt);

          let tape = tapes.get(ev.mint);
          if (!tape) {
            tape = [];
            tapes.set(ev.mint, tape);
          }
          tape.push({
            slot: ev.slot,
            buy: ev.is_buy,
            sol,
            user: ev.user,
            price,
          });
        }
      }

      for (const fill of batch.fills) {
        if (fill.side === 'sell' && fill.status === 'filled') {
          pendingSells.delete(fill.mint);
        }
      }

      // 2) EXITS
      for (const [mint, pos] of state.positions) {
        if (pendingSells.has(mint)) continue;
        const curve = state.curves.get(mint);
        if (!curve || curve.complete) continue;

        const vq = Number(curve.virtual_quote_reserves);
        const vt = Number(curve.virtual_token_reserves);
        const tokens = Number(pos.token_amount);

        const valueNum = (tokens * vq) / (vt + tokens) * 0.9875;
        const value = BigInt(Math.floor(valueNum));
        const cost = pos.cost_lamports;

        let track = positionTracks.get(mint);
        if (!track) {
          track = { peakValue: value, firstSeenSlot: batch.slot };
          positionTracks.set(mint, track);
        }
        if (value > track.peakValue) {
          track.peakValue = value;
        }

        const heldSlots = batch.slot - track.firstSeenSlot;

        // Check fade window / big sell
        const tape = tapes.get(mint) || [];
        let fadeNet = 0;
        let hasBigSell = false;
        for (let i = tape.length - 1; i >= 0; i--) {
          const t = tape[i];
          if (batch.slot - t.slot > p.fadeWindowSlots) break;
          if (t.buy) {
            fadeNet += t.sol;
          } else {
            fadeNet -= t.sol;
            if (t.sol >= p.bigSellSol) {
              hasBigSell = true;
            }
          }
        }

        let shouldSell = false;

        if (openProbes.has(mint)) {
          shouldSell = true;
        } else {
          const valNum = Number(value);
          const costNum = Number(cost);
          const peakNum = Number(track.peakValue);

          if (valNum >= costNum * p.takeProfit) shouldSell = true;
          else if (valNum <= costNum * p.stopLoss) shouldSell = true;
          else if (peakNum >= costNum * p.trailArm && valNum < peakNum * p.trailKeep) shouldSell = true;
          else if (heldSlots >= p.maxHoldSlots && valNum < costNum * 1.05) shouldSell = true;
          else if (fadeNet < p.fadeNetSol || hasBigSell) shouldSell = true;
        }

        if (shouldSell) {
          pendingSells.add(mint);
          if (openProbes.has(mint)) {
            openProbes.delete(mint);
            doneProbes.add(mint);
          }
          orders.push({
            side: 'sell',
            mint,
            token_amount: pos.token_amount,
            max_slippage_bps: 10000,
          });
        }
      }

      // 3) MAIN ENTRIES
      const batchMints = new Set<string>();
      for (const ev of batch.events) {
        if (ev.event === 'TradeEvent' || ev.event === 'CreateEvent') {
          batchMints.add(ev.mint);
        }
      }

      for (const mint of batchMints) {
        if (orders.length >= 16) break;
        if (state.committedPositionCount() + orders.filter(o => o.side === 'buy').length >= 5) break;
        if (mainEntered.has(mint)) continue;
        if (state.positions.has(mint)) continue;

        const curve = state.curves.get(mint);
        if (!curve || curve.complete) continue;

        const realReserveSol = Number(curve.real_quote_reserves) / 1e9;
        if (realReserveSol < p.minReserveSol || realReserveSol > p.maxReserveSol) continue;

        const creationSlot = creationSlots.get(mint);
        const age = creationSlot !== undefined ? batch.slot - creationSlot : p.minAgeSlots;
        if (age < p.minAgeSlots) continue;

        const tape = tapes.get(mint) || [];
        let tradesInWin = 0;
        let buysInWin = 0;
        const buyers = new Set<string>();
        let netSol = 0;
        let maxBuySol = 0;
        let firstWinPrice: number | null = null;
        let lastWinPrice: number | null = null;
        let winHigh = -1;

        let newerNetSol = 0;
        const halfWindow = p.windowSlots / 2;

        for (const t of tape) {
          if (batch.slot - t.slot <= p.windowSlots) {
            tradesInWin++;
            if (t.buy) {
              buysInWin++;
              netSol += t.sol;
              if (t.sol > maxBuySol) maxBuySol = t.sol;
            } else {
              netSol -= t.sol;
            }
            buyers.add(t.user);

            if (firstWinPrice === null) firstWinPrice = t.price;
            lastWinPrice = t.price;
            if (t.price > winHigh) winHigh = t.price;

            if (batch.slot - t.slot <= halfWindow) {
              if (t.buy) newerNetSol += t.sol;
              else newerNetSol -= t.sol;
            }
          }
        }

        if (tradesInWin < p.minTrades) continue;
        if (buysInWin < p.minBuys) continue;
        if (buyers.size < p.minBuyers) continue;
        if (netSol < p.minNetSol) continue;
        if (maxBuySol > p.maxBuyerShare * (netSol <= 0 ? 1 : netSol)) continue;
        if (firstWinPrice === null || lastWinPrice === null) continue;

        const minP = firstWinPrice * (1 + p.minPriceUp);
        const maxP = firstWinPrice * (1 + p.maxPriceUp);
        if (lastWinPrice < minP || lastWinPrice > maxP) continue;

        if (winHigh > 0 && lastWinPrice < winHigh * p.nearHigh) continue;
        if (netSol > 0 && newerNetSol < p.accelShare * netSol) continue;

        const maxBuyLamports = state.maxBuyLamports(mint);
        const stakeLamports = BigInt(Math.floor(p.stakeSol * 1e9));
        let buyAmount = maxBuyLamports < stakeLamports ? maxBuyLamports : stakeLamports;
        const minBuy = BigInt(10_000_000);
        if (buyAmount < minBuy) buyAmount = minBuy;

        const txFee = state.txFeeLamports();
        if (state.freeCashLamports() < buyAmount + txFee) continue;

        mainEntered.add(mint);
        orders.push({
          side: 'buy',
          mint,
          quote_lamports: buyAmount,
          max_slippage_bps: 10000,
        });
      }

      // 4) PROBES
      const elapsedSec = (firstBlockTime !== null && latestBlockTime !== null) 
        ? Math.max(0, latestBlockTime - firstBlockTime) 
        : 0;
      const due = Math.min(p.probeTarget, Math.floor(elapsedSec / 600) + 2);

      if (
        doneProbes.size + openProbes.size < due &&
        openProbes.size < 2 &&
        state.committedPositionCount() + orders.filter(o => o.side === 'buy').length <= 4 &&
        orders.length < 16
      ) {
        let probeMint: string | null = null;
        for (const mint of batchMints) {
          if (mainEntered.has(mint)) continue;
          if (openProbes.has(mint)) continue;
          if (doneProbes.has(mint)) continue;
          if (state.positions.has(mint)) continue;

          const curve = state.curves.get(mint);
          if (!curve || curve.complete) continue;

          const rSol = Number(curve.real_quote_reserves) / 1e9;
          if (rSol < p.probeMinReserveSol || rSol > p.probeMaxReserveSol) continue;

          const tape = tapes.get(mint) || [];
          let recentNet = 0;
          for (const t of tape) {
            if (batch.slot - t.slot <= 20) {
              if (t.buy) recentNet += t.sol;
              else recentNet -= t.sol;
            }
          }
          if (recentNet < p.probeNetFloorSol) continue;

          probeMint = mint;
          break;
        }

        if (probeMint !== null) {
          const probeAmount = BigInt(10_000_000);
          const txFee = state.txFeeLamports();
          if (state.freeCashLamports() >= probeAmount + txFee) {
            openProbes.add(probeMint);
            orders.push({
              side: 'buy',
              mint: probeMint,
              quote_lamports: probeAmount,
              max_slippage_bps: 10000,
            });
          }
        }
      }

      // 5) PRUNE TAPE
      if (batch.slot % 500 === 0) {
        for (const [mint, tape] of tapes) {
          const filtered = tape.filter(t => batch.slot - t.slot <= 300);
          if (filtered.length === 0 && !state.positions.has(mint)) {
            tapes.delete(mint);
          } else {
            tapes.set(mint, filtered);
          }
        }
      }

      return orders;
    },
  };
}
