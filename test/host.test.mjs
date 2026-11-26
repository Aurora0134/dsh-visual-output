import test from 'node:test';
import assert from 'node:assert/strict';
import { apply } from '../index.js';

function harness(config = {}) {
  const tools = [];
  const sections = [];
  const ctx = {
    tools: {
      register(definition, options) {
        tools.push({ definition, options });
      },
      get(name) {
        const entry = tools.find((candidate) => candidate.definition.name === name);
        if (entry === undefined) return undefined;
        if (typeof entry.options?.when === 'function' && !entry.options.when()) return undefined;
        return entry.definition;
      },
    },
    systemPrompt: {
      section(section) {
        sections.push(section);
      },
    },
    on() {},
    get(name) {
      if (name === 'agents') return { turnBoundaryOf: () => ({ lastTurn: 1 }) };
      return undefined;
    },
  };
  apply(ctx, config);
  const byName = (name) => tools.find((entry) => entry.definition.name === name).definition;
  return { tools, sections, byName };
}

test('registers the guide tool and the routing prompt section', () => {
  const h = harness();
  assert.deepEqual(h.tools.map((entry) => entry.definition.name), ['visual_guide']);
  assert.equal(h.sections.length, 1);
  const text = h.sections[0].text({ scope: undefined, toolSet: undefined });
  assert.equal(text.includes('dsh-ui'), true);
  assert.equal(text.includes('dsh-visual'), true);
  assert.equal(text.includes('visual_guide'), true);
  assert.equal(text.includes('show_visual'), false);
});

test('chart guidance can be turned off', () => {
  const h = harness({ charts: false });
  const text = h.sections[0].text({ scope: undefined, toolSet: undefined });
  assert.equal(text.includes('dsh-ui'), false);
  assert.equal(text.includes('dsh-visual'), true);
});

test('visual guidance follows the guide tool availability', () => {
  const off = harness({ enabled: false });
  const text = off.sections[0].text({ scope: undefined, toolSet: undefined });
  assert.equal(text.includes('dsh-visual'), false);
});

test('config can disable the guide tool', () => {
  const h = harness({ enabled: false });
  assert.equal(h.tools[0].options.when(), false);
});

test('guide returns the six sections', () => {
  const h = harness();
  const guide = h.byName('visual_guide').execute({}, {});
  for (const heading of ['## Canvas', '## Color', '## Typography', '## Spacing and strokes', '## Scenarios', '## Hard limits']) {
    assert.equal(guide.includes(heading), true, heading);
  }
  assert.equal(guide.includes('show_visual'), false);
});
