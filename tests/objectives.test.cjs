const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const vm = require("node:vm");

const source = readFileSync(join(__dirname, "..", "script.js"), "utf8");
const theme = "C|Saúde|Cura";
const otherTheme = "M|Atenção|Foco";

function boot(saved = {}) {
  const storage = new Map(Object.entries(saved));
  const nodes = new Map();
  const handlers = {};
  const app = { storage, focused: null, pdf: "" };
  function node(selector) {
    if (!nodes.has(selector)) nodes.set(selector, {
      innerHTML: "", textContent: "", hidden: false,
      classList: { add() {}, remove() {} },
      focus() { app.focused = selector; }
    });
    return nodes.get(selector);
  }
  const context = vm.createContext({
    localStorage: { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) },
    document: {
      querySelector: node,
      getElementById: id => node(`#${id}`),
      addEventListener: (event, handler) => { handlers[event] = handler; },
      createElement: () => ({
        textContent: "",
        get innerHTML() { return this.textContent.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); },
        click() {}
      })
    },
    Blob: class { constructor(parts) { app.pdf = parts.join(""); } },
    URL: { createObjectURL: () => "blob:test", revokeObjectURL() {} },
    setTimeout() {}
  });
  vm.runInContext(source, context);
  app.run = code => vm.runInContext(code, context);
  app.node = node;
  app.objectives = () => JSON.parse(app.run("JSON.stringify(state.objectives)"));
  app.add = id => handlers.click({ target: { closest: selector => selector === "[data-add-objective]" ? { dataset: { addObjective: id } } : null } });
  app.input = (id, index, value) => {
    const counter = {};
    handlers.input({ target: { matches: () => true, dataset: { objective: id, objectiveIndex: String(index) }, value, nextElementSibling: counter } });
    return counter.textContent;
  };
  return app;
}

function saved(objectives = {}) {
  return {
    "pdsonhos-selected": JSON.stringify([theme, otherTheme]),
    "pdsonhos-objectives": JSON.stringify(objectives)
  };
}

test("preserves legacy objectives and existing lists when loading", () => {
  const app = boot(saved({ [theme]: "Cuidar da saúde", [otherTheme]: ["Ler", "Estudar"] }));
  assert.deepEqual(app.objectives(), { [theme]: ["Cuidar da saúde"], [otherTheme]: ["Ler", "Estudar"] });
  app.run("renderObjectives()");
  const html = app.node("#objectives-list").innerHTML;
  assert.equal((html.match(/data-objective-index=/g) || []).length, 3);
  assert.equal((html.match(/data-add-objective=/g) || []).length, 2);
});

test("adds objectives to the chosen theme, preserves text and focuses the new field", () => {
  const app = boot(saved({ [theme]: "Primeiro", [otherTheme]: ["Outro tema"] }));
  app.add(theme);
  assert.match(app.focused, /-1$/);
  assert.equal(app.input(theme, 1, "Segundo"), "7/100");
  app.add(theme);
  assert.match(app.focused, /-2$/);
  app.input(theme, 2, "Terceiro");
  app.input(theme, 0, "Primeiro editado");
  assert.deepEqual(app.objectives()[theme], ["Primeiro editado", "Segundo", "Terceiro"]);
  assert.deepEqual(app.objectives()[otherTheme], ["Outro tema"]);
  const reloaded = boot(Object.fromEntries(app.storage));
  assert.deepEqual(reloaded.objectives(), app.objectives());
});

test("starts with one blank field and adds to previously empty themes", () => {
  const app = boot(saved());
  app.run("renderObjectives()");
  assert.equal((app.node("#objectives-list").innerHTML.match(/data-objective-index="0"/g) || []).length, 2);
  app.add(theme);
  assert.deepEqual(app.objectives()[theme], ["", ""]);
});

test("shows all completed objectives in the map, escapes text and skips blank fields", () => {
  const app = boot(saved({ [theme]: ["  Primeiro  ", "", "   ", '<ação> & "cuidado"'] }));
  app.run("renderMap()");
  const html = app.node("#map-content").innerHTML;
  assert.ok(html.includes("<li>Primeiro</li>"));
  assert.ok(html.includes("<li>&lt;ação&gt; &amp; &quot;cuidado&quot;</li>"));
  assert.equal((html.match(/<li>/g) || []).length, 2);
  assert.ok(html.includes("Objetivo ainda não definido."));
});

test("exports every completed objective and handles blank themes in the PDF", () => {
  const app = boot(saved({ [theme]: ["Primeiro objetivo", "", "Segundo objetivo"] }));
  app.run("generatePdf()");
  assert.ok(app.pdf.startsWith("%PDF-1.4"));
  assert.ok(app.pdf.includes("1. Primeiro objetivo"));
  assert.ok(app.pdf.includes("2. Segundo objetivo"));
  assert.ok(app.pdf.includes("Objetivo ainda nao definido."));
  assert.ok(!app.pdf.includes("3. Segundo objetivo"));
});

test("handles no selected themes and paginates many objectives", () => {
  const empty = boot();
  empty.run("renderObjectives(); renderMap(); generatePdf()");
  assert.equal(empty.node("#empty-objectives").hidden, false);
  assert.equal(empty.node("#objectives-list").hidden, true);
  assert.ok(empty.pdf.includes("Nenhum tema selecionado."));
  const app = boot(saved({ [theme]: Array.from({ length: 60 }, (_, index) => `Objetivo ${index + 1}`) }));
  app.run("generatePdf()");
  assert.ok(app.pdf.includes("60. Objetivo 60"));
  assert.match(app.pdf, /\/Count 2\b/);
});
