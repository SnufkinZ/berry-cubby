import { execFileSync } from 'node:child_process';
import { room } from '../../dev/rooms/generated/flashcards';
import { createInterimLogicLayer, type CompiledRoom } from '../../logic/__tests__/fixtures/interim';
import { playFlashcards } from './flashcards.contract';

it('ships the bundle built from the current guest sources', () => {
  execFileSync(process.execPath, ['scripts/build-guest.mjs','--check']);
});

it('preserves the wire description through a mixed round, missed-card practice and a fresh deck', async () => {
  const setup = new Function('__api', '__props', room.script) as CompiledRoom['setup'];
  const messages = await playFlashcards(createInterimLogicLayer({ flashcards: { ...room, setup } }));
  expect(messages).toMatchSnapshot();
});
