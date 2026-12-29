/** What the user can take out of the app for whoever repairs it (design_agent §4.9): how it ran, and the code of the rooms. Plain text. */
import Constants from 'expo-constants';
import { Platform } from 'react-native';

import { frameTimes, type Exit } from '../world/frameTimes';
import { endingOf, earlierRuns, exits, thisRun, type Run } from './blackBox';
import { ROOM_PACKAGES } from './config';
import { traceLines } from './trace';
import { roomHistory } from './roomHistory';
import type { LoggedProblem } from './ShellProvider';

const CHANGES = 20;
const clock = (iso: string) => iso.replace('T', ' ').replace(/\.\d+Z$/, 'Z');
const fence = (language: string, text: string) => ['```' + language, text.replace(/```/g, '` ` `'), '```'];

/** The code of every room that is not as it came with the app: hers, and those that were changed. */
export function roomsCode(): { count: number; text: string } {
  const hers = roomHistory.herRooms().map((r) => r.room);
  const lines: string[] = [];
  let count = 0;
  for (const room of [...Object.keys(ROOM_PACKAGES), ...hers]) {
    let head;
    try { head = roomHistory.existingHead(room); } catch (e) {
      lines.push(`# ${room}`, `It could not be read: ${e instanceof Error ? e.message : String(e)}`, '');
      continue;
    }
    if (!head || (head.version < 2 && !hers.includes(room))) continue;
    count++;
    const { script, pages, ...rest } = head.document;
    lines.push(`# ${room}`, `Version ${head.version}${hers.includes(room) ? ', a room she built' : ', came with the app and was changed'}`, '', '## Changes, the last first');
    try {
      for (const c of roomHistory.history(room).slice(0, CHANGES)) lines.push(`- ${c.version}: ${c.kind} by ${c.actor}${c.reason ? `, ${c.reason}` : ''}`);
    } catch { lines.push('- could not be read'); }
    lines.push('', '## Script', ...fence('js', script), '');
    for (const page of pages) lines.push(`## Page ${page.name}`, ...fence('json', JSON.stringify(page.tree, null, 1)), '');
    // Arts are long; a line each is enough to put them back.
    lines.push('## The rest: arts, scores, data', ...fence('json', JSON.stringify(rest)), '');
  }
  return { count, text: lines.join('\n') };
}

const runLines = (r: Run, how: string) => [
  `### ${clock(r.from)} to ${clock(r.last)}: ${how}`,
  ...r.faults.flatMap((f) => [`- ${clock(f.at)} ${f.fatal ? 'FATAL ' : ''}error: ${f.message}`, ...(f.stack ? fence('', f.stack) : [])]),
  ...(r.memory.length ? [`- memory in MB: ${r.memory.map((m) => m.mb).join(' ')}`] : []),
  ...r.steps.map((s) => `- ${clock(s.at)} ${s.what}`),
  '',
];
const HOW = { error: 'ended by an error in the app', gone: 'ended while it was in use', left: 'ended after the user had left it' };
export const exitLine = (e: Exit) => `${clock(new Date(e.at).toISOString())} ${e.reason}${e.why ? ` (${e.why})` : ''}, ${e.front ? 'in front' : 'in the background'}, ${Math.round(e.mb)} MB`;

export async function reportText({ problems, speed }: { problems: readonly LoggedProblem[]; speed: readonly string[] }): Promise<string> {
  const [runs, ends, mb, phone] = await Promise.all([earlierRuns(), exits(), frameTimes?.memory?.().catch(() => null), frameTimes?.phone?.().catch(() => null)]);
  const c = (Platform.constants ?? {}) as { Brand?: string; Model?: string };
  const { text, count } = roomsCode();
  const traces: string[][] = [];
  // One after the other: each may be a megabyte.
  for (const e of ends) {
    const trace = await frameTimes?.trace?.(e.at).catch(() => null);
    traces.push(trace ? traceLines(trace) : []);
  }
  return [
    '# BerryCubby report', clock(new Date().toISOString()),
    `App ${Constants.expoConfig?.version ?? '?'}${__DEV__ ? ' (development)' : ''} on ${[c.Brand, c.Model].filter(Boolean).join(' ')} ${Platform.OS} ${Platform.Version ?? ''}`,
    ...(typeof mb === 'number' ? [`Memory now: ${Math.round(mb)} MB`] : []),
    ...(phone ? [`Phone: ${Math.round(phone.total)} MB, ${Math.round(phone.free)} MB free${phone.low ? ', running low' : ''}; one app gets ${Math.round(phone.most)} MB of code memory`] : []),
    '', '## How earlier runs ended, as Android has it', ...(ends.length ? ends.flatMap((e, i) => [`- ${exitLine(e)}`, ...(traces[i].length ? fence('', traces[i].join('\n')) : [])]) : ['- nothing on record']),
    '', '## This run', ...runLines(thisRun(), 'still going'),
    '## Runs before', ...(runs.length ? runs.flatMap((r) => runLines(r, HOW[endingOf(r)])) : ['- none on record']),
    '', '## Problems of rooms in this run', ...(problems.length ? problems.map(({ room, problem }) => `- ${room}: ${problem.code}, ${problem.detail}`) : ['- none']),
    '', '## Last speed test', ...(speed.length ? speed.map((l) => `- ${l}`) : ['- none in this run']),
    '', `## Rooms with code of their own: ${count}`, '', text,
  ].join('\n');
}
