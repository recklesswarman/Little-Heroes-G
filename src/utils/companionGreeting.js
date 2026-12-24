/**
 * Lazy-only companion greeting helper backed by shared/petPersonas.js.
 * Kept separate from src/utils/userCopy.js and src/components/companionDisplay.js
 * so eager startup views do not pull the 24-pet persona catalog into critical-path chunks.
 */
import { resolvePetPersona } from '../../shared/petPersonas.js';
import { DEFAULT_COMPANION_NAME, getCompanionCopy } from './userCopy.js';

/**
 * Resolves a friendly spoken greeting for any built-in companion (via shared/petPersonas.js)
 * or custom Parent Studio pet (falling back to a friendly default built from getCompanionCopy).
 * @param {object | string | number | null | undefined} petOrId
 * @param {object | null | undefined} [customPet]
 * @returns {string}
 */
export function getCompanionGreeting(petOrId = null, customPet = null) {
  const petObj = (petOrId && typeof petOrId === 'object')
    ? petOrId
    : (customPet && typeof customPet === 'object' ? customPet : null);
  const rawId = (petOrId && typeof petOrId === 'object') ? petOrId.id : petOrId;

  if (petObj?.isCustom) {
    const directGreeting = typeof petObj.greeting === 'string' ? petObj.greeting.trim() : '';
    if (directGreeting) return directGreeting;
    const customLine = Array.isArray(petObj.customVoiceLines)
      ? petObj.customVoiceLines.find((line) => typeof line === 'string' && line.trim())
      : '';
    if (customLine) return customLine.trim();
    const companion = getCompanionCopy(petObj);
    return `Hi Little Hero! I'm ${companion.shortName}! Let's go on an adventure!`;
  }

  if (rawId !== undefined && rawId !== null && String(rawId).trim() !== '') {
    const persona = resolvePetPersona(rawId, petObj);
    if (persona && typeof persona.greeting === 'string' && persona.greeting.trim()) {
      const normalizedRaw = String(rawId).trim().toLowerCase();
      const fellBackToRex = persona.id === '1' && normalizedRaw !== '1' && normalizedRaw !== 'rex';
      if (!fellBackToRex) {
        return persona.greeting.trim();
      }
    }
  }

  const companion = getCompanionCopy(petObj);
  if (companion.shortName === DEFAULT_COMPANION_NAME) {
    return "Hi Little Hero! Let's go on an adventure!";
  }
  return `Hi Little Hero! I'm ${companion.shortName}! Let's go on an adventure!`;
}
