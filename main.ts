import { runBot } from './vendor/makefun-bot.ts';
import { createStrategy, DEFAULT_PARAMS } from './strategy.ts';

// Run the default trading strategy
await runBot(createStrategy(DEFAULT_PARAMS));
