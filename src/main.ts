import { openShell } from './shell';
import { crowd, demo } from './sim/scenarios';
import { App } from './ui/app';

const shell = await openShell();
const settings = await shell.load();

/** In a browser, ?crowd or ?demo plays a simulated scenario instead of real hooks. `skip` jumps ahead, in seconds. */
const query = new URLSearchParams(shell.desktop ? '' : location.search);
const script = () => {
  const start = Date.now() - Number(query.get('skip') ?? 0) * 1000;
  if (query.has('demo')) return demo(start).sorted();
  if (!query.has('crowd')) return undefined;
  const signals = crowd({ seed: Number(query.get('seed') ?? 1) }).sorted();
  return signals.map((signal) => ({ ...signal, at: signal.at + start }));
};

await new App(document.querySelector('#app')!, shell, settings).start(script());
