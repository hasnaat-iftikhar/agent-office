import { place, Simulation, type Options, type Task } from './simulate';

export const DEMO_LENGTH = 44_000;

/** The session shown on first launch and in the demo GIF. It ends with an agent two rooms down asking for permission. */
export function demo(offset = 0): Simulation {
  const sim = new Simulation({ seed: 7 });

  const login = sim.session(place('shop-app', { branch: 'main' }), 'Fix login bug', `demo-login-${offset}`);
  login.hook(offset, 'UserPromptSubmit');
  login.hook(offset + 900, 'PreToolUse', { tool: 'Read', toolUseId: 'd1' });
  login.hook(offset + 2_400, 'PostToolUse', { tool: 'Read', toolUseId: 'd1' });
  const explorers: Task[] = [
    ['Find the login form', 'Login form is in LoginForm.tsx', 'LoginForm.tsx'],
    ['Find the session code', 'Sessions expire in auth/session.ts', 'session.ts'],
    ['Find the tests', 'Tests live in login.test.ts', 'login.test.ts'],
  ].map(([description, result, file]) => ({
    type: 'Explore',
    description: description!,
    result: result!,
    steps: [['Grep', 3_000], ['WebSearch', 5_000], ['Read', 6_000, file!], ['Grep', 5_000], ['Read', 9_000, file!]],
  }));
  sim.run(login, 'main', { type: 'main', team: [...explorers, { type: 'worker', description: 'Write the fix', steps: [['Read', 3_000, 'session.ts'], ['Edit', 6_000, 'session.ts'], ['Bash', 26_000, 'Run the login tests']] }] }, offset + 3_000);

  const reviewer = { agentId: `demo-reviewer-${offset}`, agentType: 'reviewer' };
  const tester = { agentId: `demo-tester-${offset}`, agentType: 'tester' };
  const linter = { agentId: `demo-linter-${offset}`, agentType: 'linter' };
  const start = (at: number, parent: object, child: { agentId: string; agentType: string }, description: string) => {
    const toolUseId = `call-${child.agentId}`;
    login.hook(at, 'PreToolUse', { ...parent, tool: 'Agent', toolUseId, spawn: { type: child.agentType, description } });
    login.hook(at + 20, 'SubagentStart', child);
    sim.signals.push({ kind: 'meta', at: at + 50, sessionId: login.id, agentId: child.agentId, toolUseId });
  };
  const todo = (at: number, task: { id: string; text?: string; status?: 'in_progress' | 'completed' }) =>
    login.hook(offset + at, 'PostToolUse', { tool: task.text ? 'TaskCreate' : 'TaskUpdate', toolUseId: `todo-${at}`, task });
  todo(100, { id: '1', text: 'Reproduce the login bug' });
  todo(120, { id: '2', text: 'Find where sessions expire' });
  todo(140, { id: '3', text: 'Write the fix' });
  todo(160, { id: '4', text: 'Review and test it' });
  todo(2_500, { id: '1', status: 'completed' });
  todo(3_000, { id: '2', status: 'in_progress' });
  todo(16_000, { id: '2', status: 'completed' });
  todo(16_100, { id: '3', status: 'in_progress' });
  login.hook(offset + 2_600, 'PostToolUse', { tool: 'Edit', toolUseId: 'd0', file: 'src/auth/session.ts' });
  start(offset + 5_000, {}, reviewer, 'Review the fix');
  login.hook(offset + 7_000, 'PostToolUse', { ...reviewer, tool: 'Read', toolUseId: 'd5', file: 'src/auth/session.ts' });
  login.hook(offset + 9_000, 'PreToolUse', { ...reviewer, tool: 'SendMessage', toolUseId: 'd6', message: { to: 'team-lead', summary: 'Fix looks right, starting tests' } });
  start(offset + 11_000, reviewer, tester, 'Run the login tests');
  start(offset + 11_200, reviewer, linter, 'Check code style');
  login.hook(offset + 12_000, 'PreToolUse', { ...linter, tool: 'Bash', toolUseId: 'd2', target: 'Run the linter' });
  login.hook(offset + 12_100, 'PreToolUse', { ...linter, tool: 'Read', toolUseId: 'd7', target: 'eslint.config.js' });
  login.hook(offset + 12_200, 'PreToolUse', { ...linter, tool: 'Grep', toolUseId: 'd8' });
  login.hook(offset + 13_000, 'PreToolUse', { ...tester, tool: 'Read', toolUseId: 'd3' });
  login.hook(offset + 15_000, 'PostToolUse', { ...tester, tool: 'Read', toolUseId: 'd3' });
  login.hook(offset + 18_000, 'PreToolUse', { ...tester, tool: 'Bash', toolUseId: 'd4', target: 'Run the login tests' });
  login.hook(offset + 18_010, 'PermissionRequest', { ...tester, tool: 'Bash' });
  login.hook(offset + DEMO_LENGTH - 2_000, 'SessionEnd');

  const search = sim.session(place('shop-app', { sub: 'packages/search', branch: 'feat-search' }), 'Add search', `demo-search-${offset}`);
  search.turn(offset + 1_500, { steps: [['Read', 4_000], ['WebFetch', 7_000], ['Edit', 8_000], ['Bash', 18_000]] });
  search.hook(offset + DEMO_LENGTH - 2_000, 'SessionEnd');

  const tests = sim.session(place('shop-app', { branch: 'tests' }), 'Update tests', `demo-tests-${offset}`);
  tests.turn(offset + 800, { steps: [['Edit', 4_000], ['Bash', 4_000]] });
  tests.hook(offset + DEMO_LENGTH - 2_000, 'SessionEnd');

  const api = sim.session(place('api', { branch: 'main' }), 'Rate limits', `demo-api-${offset}`);
  api.turn(offset + 400, { steps: [['WebSearch', 9_000], ['Read', 6_000], ['Edit', 9_000], ['Bash', 12_000]] });
  api.hook(offset + DEMO_LENGTH - 2_000, 'SessionEnd');

  const docs = sim.session(place('docs', { branch: 'main' }), 'Rewrite the quick start', `demo-docs-${offset}`);
  docs.turn(offset + 2_000, { team: [{ type: 'writer', steps: [['Read', 5_000], ['Write', 24_000]] }] });
  docs.hook(offset + DEMO_LENGTH - 2_000, 'SessionEnd');

  return sim;
}

const TYPES = ['worker', 'reviewer', 'tester', 'Explore', 'general-purpose', 'plugin:helper'] as const;
const TOOLS = ['Bash', 'Read', 'Edit', 'Write', 'Grep', 'WebSearch', 'WebFetch'] as const;

/** Many projects, sessions and agents at once, with heavy use of the same agent types to stress parent matching. */
export function crowd({ projects = 10, sessions = 30, agents = 100, ...options }: Options & { projects?: number; sessions?: number; agents?: number } = {}): Simulation {
  const sim = new Simulation(options);
  let left = agents;
  const task = (depth: number, budget: number): Task => {
    const steps = Array.from({ length: sim.between(1, 4) }, (): [string, number] => [sim.pick(TOOLS), sim.between(800, 9_000)]);
    const size = depth >= 3 ? 0 : Math.min(left, budget);
    left -= size;
    const team = Array.from({ length: size }, () => task(depth + 1, sim.between(0, 2)));
    return { type: sim.pick(TYPES), steps, team };
  };
  for (let i = 0; i < sessions; i += 1) {
    const n = i % projects;
    // Two pairs of projects share a folder name.
    const name = n >= projects - 2 ? `project-${n - (projects - 2)}` : `project-${n}`;
    const where = place(name, { parent: n >= projects - 2 ? 'client-b' : 'client-a', branch: `branch-${i}` });
    const perSession = Math.ceil(left / (sessions - i) / 2);
    const session = sim.session(where, i % 5 === 0 ? undefined : `Task number ${i}`);
    session.turn(sim.between(0, 2_000), task(0, perSession));
  }
  return sim;
}
