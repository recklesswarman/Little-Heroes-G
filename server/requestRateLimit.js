// Lightweight per-IP rate limiter and IP helper shared across server routes
// without pulling in heavy AI or story-engine modules at cold startup.
export { isRateLimited, getRequestIp } from '../shared/storyEngine/requestRateLimit.js';
