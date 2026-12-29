/** What may be handed on of what Android wrote about a crash (design_agent §4.9). */
import { traceLines } from '../trace';

const text = (s: string) => [...new TextEncoder().encode(s)];
const varint = (n: number): number[] => (n < 128 ? [n] : [(n % 128) + 128, ...varint(Math.floor(n / 128))]);
const num = (no: number, n: number) => [...varint(no * 8), ...varint(n)];
const part = (no: number, bytes: number[]) => [...varint(no * 8 + 2), ...varint(bytes.length), ...bytes];
const frame = (file: string, name: string, pc = 0x1f40) => part(4, [...num(1, pc), ...num(2, 0x7a12345678), ...(name ? part(4, text(name)) : []), ...num(5, 28), ...part(6, text(file)), ...part(8, text('buildid'))]);
const thread = (id: number, name: string, frames: number[][]) => part(16, [...num(1, id), ...part(2, [
  ...num(1, id), ...part(2, text(name)), ...part(3, [...part(1, text('x0')), ...num(2, 5)]), ...frames.flat(),
  ...part(5, [...part(1, text('x0')), ...part(4, text('dear diary, my secret'))]),
])]);
const tombstone = [
  ...part(2, text('google/panther')), ...num(5, 100), ...num(6, 4321), ...part(9, text('com.berry')),
  ...part(10, [...num(1, 11), ...part(2, text('SIGSEGV')), ...num(3, 1), ...part(4, text('SEGV_MAPERR'))]),
  ...part(14, text('Scudo ERROR: out of memory\n')), ...part(15, part(1, text('null pointer dereference'))),
  ...thread(100, 'main', [frame('/system/lib64/libc.so', 'epoll_wait')]),
  ...thread(4321, 'mqt_v_js', [frame('/data/app/~~x==/com.berry/lib/arm64/librnskia.so', 'SkSurface::draw()'), frame('/data/app/~~x==/com.berry/lib/arm64/libhermes.so', '')]),
  ...part(18, [...part(1, text('main')), ...part(2, part(6, text('sk-my-key said hello')))]),
];
const crash = (bytes: number[]) => traceLines({ crash: true, data: Buffer.from(bytes).toString('base64') });

it('names the cause and the functions of the thread that crashed, and nothing of memory or the log', () => {
  const lines = crash(tombstone);
  expect(lines).toEqual([
    'SIGSEGV (SEGV_MAPERR)', 'cause: null pointer dereference', 'abort: Scudo ERROR: out of memory', 'thread: mqt_v_js',
    '#00 librnskia.so SkSurface::draw()+28', '#01 libhermes.so 0x1f40',
  ]);
  expect(lines.join()).not.toMatch(/secret|sk-my-key/);
});

it('gives what there is of one that was cut off or is something else', () => {
  expect(crash(tombstone.slice(0, 90))[0]).toBe('SIGSEGV (SEGV_MAPERR)');
  for (let i = 0; i < tombstone.length; i += 7) expect(crash(tombstone.slice(0, i)).join()).not.toMatch(/secret|sk-my-key/);
  expect(crash(text('not a tombstone at all'))).toEqual([]);
  expect(traceLines({ crash: true, data: '***' })).toEqual([]);
});

it('of an app that did not answer it keeps the stacks of its own threads', () => {
  const data = `----- pid 100 at 2026-12-29 -----
Cmd line: com.berry secret

"main" prio=5 tid=1 Native
  | group="main" sCount=1 secret
  native: #00 pc 000000000009a2b4  /apex/com.android.runtime/lib64/bionic/libc.so (syscall+28) (BuildId: ab)
  native: #01 pc 0000000000001000  /data/app/x/lib/arm64/libworklets.so (BuildId: cd)
  at android.os.MessageQueue.nativePollOnce(Native method)
  - waiting on <0x0c> (a secret)

"OkHttp secret" prio=5 tid=9 Waiting
  at java.lang.Object.wait(Native method)

"mqt_v_js" prio=5 tid=20 Runnable
  at com.facebook.react.Bridge.call-abc(Bridge.kt:12)
`;
  expect(traceLines({ crash: false, data })).toEqual([
    'thread: main, Native', '#00 libc.so syscall+28', '#01 libworklets.so 0x1000', 'at android.os.MessageQueue.nativePollOnce(Native method)', '- waiting on <0x0c>',
    'thread: mqt_v_js, Runnable', 'at com.facebook.react.Bridge.call-abc(Bridge.kt:12)',
  ]);
});
