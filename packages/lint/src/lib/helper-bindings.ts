import { isNode } from "./pred.ts";
import { type FunctionLikeNode, isFunctionLikeNode } from "./reachability.ts";
import type { Node } from "./types.ts";

interface Binding {
  definitions: number;
  fn: FunctionLikeNode | null;
  // Undefined means no completion evidence, as with a TypeScript signature
  // or an unknown var initializer. Null blocks completion inference, as with
  // a parameter or loop-supplied value.
  initializers: FunctionLikeNode[] | null | undefined;
  written: boolean;
  replacements: FunctionLikeNode[];
}

interface Scope {
  parent: Scope | null;
  variables: boolean;
  bindings: Map<string, Binding>;
  parameters?: Map<string, Binding>;
}

const get = (node: Node, key: string): unknown =>
  (node as unknown as Record<string, unknown>)[key];
const asNode = (value: unknown): Node | null => (isNode(value) ? value : null);
const WRAPPERS = new Set([
  "ChainExpression",
  "TSAsExpression",
  "TSNonNullExpression",
  "TSSatisfiesExpression",
  "TSTypeAssertion",
  "ParenthesizedExpression",
]);

function unwrap(node: Node): Node {
  while (WRAPPERS.has(node.type)) {
    const inner = asNode(get(node, "expression"));
    if (inner == null) break;
    node = inner;
  }
  return node;
}

function literalFunctionAlternatives(value: Node): FunctionLikeNode[] | null {
  value = unwrap(value);
  if (isFunctionLikeNode(value)) return [value];
  if (value.type !== "ConditionalExpression") return null;
  const consequent = literalFunctionAlternatives(value.consequent);
  const alternate = literalFunctionAlternatives(value.alternate);
  return consequent == null || alternate == null
    ? null
    : [...consequent, ...alternate];
}

/** Visits bound names, not property keys or member-assignment receivers. */
function boundNames(pattern: Node, visit: (name: string) => void): void {
  pattern = unwrap(pattern);
  // TypeScript-ESTree exposes this wrapper, but Deno's Node union omits it.
  if ((pattern.type as string) === "TSParameterProperty") {
    boundNames(get(pattern, "parameter") as Node, visit);
    return;
  }
  switch (pattern.type) {
    case "Identifier":
      visit(pattern.name);
      break;
    case "AssignmentPattern":
      boundNames(get(pattern, "left") as Node, visit);
      break;
    case "RestElement":
      boundNames(get(pattern, "argument") as Node, visit);
      break;
    case "ArrayPattern":
      for (const item of get(pattern, "elements") as (Node | null)[])
        if (item != null) boundNames(item, visit);
      break;
    case "ObjectPattern":
      for (const item of get(pattern, "properties") as Node[])
        boundNames(
          get(item, item.type === "RestElement" ? "argument" : "value") as Node,
          visit,
        );
      break;
  }
}

/**
 * Resolves direct, single-definition local helpers with no syntactic writes.
 *
 * This is a binding index, not execution or alias analysis. Every nested body
 * is scanned, even unused/dead code. A write disqualifies only its actual
 * binding; property writes never replace the receiver binding. Parameters,
 * destructured values, and aliases are unknown, not helper definitions.
 */
export function indexHelperBindings(listener: FunctionLikeNode): {
  resolve: (reference: Node) => FunctionLikeNode | null;
  completionCandidates: (reference: Node) => readonly FunctionLikeNode[];
} {
  const scopes = new WeakMap<Node, Scope>();
  const nodes: Node[] = [];
  const iterationDeclarations = new WeakSet<Node>();
  const makeScope = (parent: Scope | null, variables = false): Scope => ({
    parent,
    variables,
    bindings: new Map(),
  });
  const lookup = (scope: Scope | undefined, name: string): Binding | null => {
    for (
      let current = scope;
      current != null;
      current = current.parent ?? undefined
    ) {
      const binding = current.bindings.get(name);
      if (binding != null) return binding;
    }
    return null;
  };
  const bind = (
    scope: Scope,
    pattern: Node | null,
    value: Node | null = null,
    kind: "value" | "var-initializer" | "uninitialized" | "signature" = "value",
  ): void => {
    if (pattern == null) return;
    const initializer =
      pattern.type === "Identifier" && value != null ? unwrap(value) : null;
    const fn =
      initializer != null && isFunctionLikeNode(initializer)
        ? initializer
        : null;
    let candidates: Binding["initializers"];
    if (kind === "uninitialized") candidates = [];
    else if (kind !== "signature") {
      const alternatives =
        initializer == null ? null : literalFunctionAlternatives(initializer);
      candidates =
        kind === "var-initializer" ? (alternatives ?? undefined) : alternatives;
    }
    boundNames(pattern, (name) => {
      const previous = scope.bindings.get(name);
      if (previous != null) {
        previous.definitions++;
        if (candidates === undefined) return;
        if (previous.initializers === undefined || candidates === null)
          previous.initializers = candidates;
        else if (previous.initializers !== null)
          previous.initializers.push(...candidates);
      } else
        scope.bindings.set(name, {
          definitions: 1,
          fn,
          initializers: candidates,
          written: false,
          replacements: [],
        });
    });
  };
  const variableScope = (scope: Scope): Scope => {
    while (!scope.variables && scope.parent != null) scope = scope.parent;
    return scope;
  };

  const visit = (value: unknown, scope: Scope): void => {
    if (Array.isArray(value)) {
      for (const item of value) visit(item, scope);
      return;
    }
    if (!isNode(value)) return;
    const node = value;
    scopes.set(node, scope);
    nodes.push(node);
    if (isFunctionLikeNode(node)) {
      if (node.type === "FunctionDeclaration")
        bind(scope, asNode(get(node, "id")), node);
      const name =
        node.type === "FunctionExpression" ? asNode(get(node, "id")) : null;
      if (name != null) {
        scope = makeScope(scope);
        bind(scope, name, node);
      }
      const parameters = makeScope(scope);
      for (const param of node.params) bind(parameters, asNode(param));
      visit(node.params, parameters);
      // Defaults have no access to declarations in the body.
      const body = makeScope(parameters, true);
      body.parameters = parameters.bindings;
      const root = asNode(node.body);
      if (root?.type === "BlockStatement") {
        scopes.set(root, body);
        visit(get(root, "body"), body);
      } else visit(root, body);
      return;
    }
    if (node.type === "SwitchStatement") {
      visit(get(node, "discriminant"), scope);
      visit(get(node, "cases"), makeScope(scope));
      return;
    }
    if (node.type === "BlockStatement" || node.type === "StaticBlock") {
      visit(get(node, "body"), makeScope(scope, node.type === "StaticBlock"));
      return;
    }
    if (node.type === "CatchClause") {
      const caught = makeScope(scope);
      bind(caught, asNode(get(node, "param")));
      visit(get(node, "param"), caught);
      visit(get(node, "body"), caught);
      return;
    }
    if (
      node.type === "ForStatement" ||
      node.type === "ForOfStatement" ||
      node.type === "ForInStatement"
    ) {
      scope = makeScope(scope);
      scopes.set(node, scope);
      if (node.type !== "ForStatement") {
        const left = asNode(get(node, "left"));
        if (left != null) iterationDeclarations.add(left);
      }
    }
    if (node.type === "ClassDeclaration" || node.type === "ClassExpression") {
      if (node.type === "ClassDeclaration")
        bind(scope, asNode(get(node, "id")));
      visit(get(node, "decorators"), scope);
      visit(get(node, "superClass"), scope);
      const inner = makeScope(scope);
      bind(inner, asNode(get(node, "id")));
      visit(get(node, "body"), inner);
      return;
    }
    if (node.type === "VariableDeclaration") {
      const variable = get(node, "kind") === "var";
      const target = variable ? variableScope(scope) : scope;
      const iteration = iterationDeclarations.has(node);
      for (const item of get(node, "declarations") as Node[]) {
        const pattern = asNode(get(item, "id"));
        const value = asNode(get(item, "init"));
        if (variable && pattern != null)
          boundNames(pattern, (name) => {
            const parameter = target.parameters?.get(name);
            if (parameter != null && !target.bindings.has(name))
              target.bindings.set(name, parameter);
          });
        bind(
          target,
          pattern,
          value,
          pattern?.type === "Identifier" && value == null && !iteration
            ? "uninitialized"
            : variable && pattern?.type === "Identifier" && !iteration
              ? "var-initializer"
              : "value",
        );
      }
    }
    // Other declaration forms must shadow, never inherit an outer helper.
    if (
      node.type === "TSEnumDeclaration" ||
      node.type === "TSModuleDeclaration" ||
      node.type === "TSDeclareFunction" ||
      node.type === "TSImportEqualsDeclaration"
    )
      bind(
        scope,
        asNode(get(node, "id")),
        null,
        node.type === "TSDeclareFunction" ? "signature" : "value",
      );
    // Deno's AST exposes fields through enumerable prototype accessors.
    for (const key in node) {
      if (key !== "parent") visit(get(node, key), scope);
    }
  };
  visit(listener, makeScope(null, true));

  // All declarations are known before resolving writes, including hoisted
  // ones and writes in closures, defaults, accessors, or coercion hooks.
  for (const node of nodes) {
    let target: Node | null = null;
    if (node.type === "AssignmentExpression")
      target = asNode(get(node, "left"));
    else if (node.type === "UpdateExpression")
      target = asNode(get(node, "argument"));
    else if (node.type === "ForOfStatement" || node.type === "ForInStatement") {
      const left = asNode(get(node, "left"));
      if (left?.type !== "VariableDeclaration") target = left;
    }
    if (target != null)
      boundNames(target, (name) => {
        const binding = lookup(scopes.get(node), name);
        if (binding == null) return;
        binding.written = true;
        const value = asNode(get(node, "right"));
        const fn = value == null ? null : unwrap(value);
        if (
          node.type === "AssignmentExpression" &&
          get(node, "operator") === "=" &&
          target.type === "Identifier" &&
          fn != null &&
          isFunctionLikeNode(fn)
        )
          binding.replacements.push(fn);
      });
  }

  return {
    resolve(reference) {
      reference = unwrap(reference);
      if (reference.type !== "Identifier") return null;
      const binding = lookup(scopes.get(reference), reference.name);
      return binding != null && binding.definitions === 1 && !binding.written
        ? binding.fn
        : null;
    },
    completionCandidates(reference) {
      reference = unwrap(reference);
      if (reference.type !== "Identifier") return [];
      const binding = lookup(scopes.get(reference), reference.name);
      // Completion evidence is additive across writes. Array inference
      // separately requires an unwritten binding.
      return binding?.initializers != null
        ? [...binding.initializers, ...binding.replacements]
        : [];
    },
  };
}
