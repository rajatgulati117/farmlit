/** Regenerates the voice agent's food list. Run from the repo root:
 *  npx tsx services/voice-agent/scripts/export-produce.ts */
import { writeFileSync } from 'node:fs';
import { produceTable } from '../../../src/voice/lexicon';

writeFileSync('services/voice-agent/src/interview_service/produce.json', `${JSON.stringify(produceTable(), null, 1)}\n`);
