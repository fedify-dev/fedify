import {
  hasIdentifierProperty,
  hasMemberExpressionCallee,
  isFunction,
  isNode,
} from "./pred.ts";
import type { FunctionLikeNode } from "./reachability.ts";
import { trackFederationVariables } from "./tracker.ts";
import type {
  AssignmentPattern,
  CallExpression,
  Expression,
  Identifier,
  Node,
  ObjectExpression,
  VariableDeclarator,
} from "./types.ts";

export const DELIVERY_METHOD_NAMES = new Set([
  "sendActivity",
  "forwardActivity",
]);

/** Methods that start a listener registration chain. */
const LISTENER_SETTER_METHODS = new Set([
  "setInboxListeners",
  "setOutboxListeners",
]);

/**
 * Methods a listener registration chain can pass through. `withIdempotency()`
 * takes a strategy rather than a callback, but a chain can reach a listener
 * through it.
 */
const LISTENER_CHAIN_METHODS = new Set([
  "authorize",
  "on",
  "onError",
  "withIdempotency",
]);

const isChainedFromListenerSetters = (
  expr: Expression,
  federationTracker: ReturnType<typeof trackFederationVariables>,
): boolean => {
  if (expr.type !== "CallExpression") return false;
  if (!hasMemberExpressionCallee(expr) || !hasIdentifierProperty(expr)) {
    return false;
  }
  const methodName = expr.callee.property.name;
  if (LISTENER_SETTER_METHODS.has(methodName)) {
    return federationTracker.isFederationObject(expr.callee.object);
  }
  if (LISTENER_CHAIN_METHODS.has(methodName)) {
    return isChainedFromListenerSetters(expr.callee.object, federationTracker);
  }
  return false;
};

const getMemberPropertyName = (expr: Expression): string | null => {
  if (expr.type !== "MemberExpression") return null;
  const property = expr.property as Node;
  if (property.type === "Identifier") return property.name;
  if (property.type === "Literal" && typeof property.value === "string") {
    return property.value;
  }
  return null;
};

/** The value of a plain `name: value` property of an object literal. */
const getObjectPropertyValue = (
  expr: ObjectExpression,
  name: string,
): Expression | null => {
  for (const prop of expr.properties) {
    if (!isNode(prop) || prop.type !== "Property" || prop.computed) continue;
    const key = prop.key;
    const keyName =
      key.type === "Identifier"
        ? key.name
        : key.type === "Literal" && typeof key.value === "string"
          ? key.value
          : null;
    if (keyName !== name || !isNode(prop.value)) continue;
    return prop.value as Expression;
  }
  return null;
};

export function unwrapContextParam(node: Node | undefined): Node | null {
  let current: Node | null = node ?? null;
  while (current?.type === "AssignmentPattern") {
    current = (current as AssignmentPattern).left as Node;
  }
  return current;
}

/**
 * Resolves an expression to the function it refers to: a direct function
 * literal, a local variable bound to one, or a property of a local object
 * literal bound to one (e.g. `handlers.deliver` where
 * `const handlers = { deliver() {} }`). Used to resolve a registered callback
 * (`.on(Activity, handler)`, `defineTask(name, { handler })`).
 */
const resolveFunctionBinding = (
  expr: Expression,
  bindings: Map<string, unknown>,
  seen = new Set<string>(),
): FunctionLikeNode | null => {
  if (isFunction(expr)) return expr;
  if (expr.type === "Identifier") {
    if (seen.has(expr.name)) return null;
    seen.add(expr.name);
    const binding = bindings.get(expr.name);
    if (binding == null || !isNode(binding)) return null;
    if (
      isFunction(binding as Expression) ||
      (binding as { type?: string }).type === "FunctionDeclaration"
    ) {
      return binding as FunctionLikeNode;
    }
    if (binding.type === "Identifier") {
      return resolveFunctionBinding(binding, bindings, seen);
    }
    return null;
  }
  if (
    expr.type === "MemberExpression" &&
    expr.object.type === "Identifier" &&
    !expr.computed
  ) {
    const binding = bindings.get(expr.object.name);
    if (
      binding == null ||
      !isNode(binding) ||
      binding.type !== "ObjectExpression"
    ) {
      return null;
    }
    const propertyName = getMemberPropertyName(expr);
    if (propertyName == null) return null;
    for (const prop of binding.properties) {
      if (!isNode(prop) || prop.type !== "Property") continue;
      const keyName =
        prop.key.type === "Identifier"
          ? prop.key.name
          : prop.key.type === "Literal" && typeof prop.key.value === "string"
            ? prop.key.value
            : null;
      if (keyName !== propertyName || !isNode(prop.value)) continue;
      const value = prop.value as unknown;
      if (
        isFunction(value as Expression) ||
        (value as { type?: string }).type === "FunctionDeclaration"
      ) {
        return value as FunctionLikeNode;
      }
    }
  }
  return null;
};

type DeliveryCallbackVisitor = {
  VariableDeclarator(node: VariableDeclarator): void;
  FunctionDeclaration(
    node: Node & { type: "FunctionDeclaration"; id: Identifier | null },
  ): void;
  CallExpression(node: CallExpression): void;
  "Program:exit"(): void;
};

/**
 * Builds the visitor a delivery rule registers: it follows
 * `setOutboxListeners()` and `setInboxListeners()` chains through their
 * `on()` registrations and `onError()` handlers, and `defineTask()` handlers,
 * through the file and, once the whole file has been seen, hands each
 * callback, resolved to its function, to `onCallback`. The callback may be an
 * inline function or a name bound to one elsewhere in the file.
 */
export function createDeliveryCallbackVisitor(
  onCallback: (callback: FunctionLikeNode) => void,
): DeliveryCallbackVisitor {
  const federationTracker = trackFederationVariables();
  const bindings = new Map<string, unknown>();
  const pendingCalls: CallExpression[] = [];

  const resolveCallback = (expr: Expression): FunctionLikeNode | null =>
    isFunction(expr) ? expr : resolveFunctionBinding(expr, bindings);

  const inspectCall = (node: CallExpression): void => {
    if (!hasMemberExpressionCallee(node) || !hasIdentifierProperty(node)) {
      return;
    }
    const methodName = node.callee.property.name;

    if (methodName === "defineTask") {
      if (!federationTracker.isFederationObject(node.callee.object)) return;
      if (node.arguments.length < 2) return;
      const options = node.arguments[1] as unknown;
      if (!isNode(options) || options.type !== "ObjectExpression") return;
      const handler = getObjectPropertyValue(options, "handler");
      if (handler == null) return;
      const resolvedHandler = resolveCallback(handler);
      if (resolvedHandler != null) onCallback(resolvedHandler);
      return;
    }

    if (methodName !== "on" && methodName !== "onError") return;
    if (!isChainedFromListenerSetters(node.callee.object, federationTracker)) {
      return;
    }
    const index = methodName === "on" ? 1 : 0;
    if (node.arguments.length <= index) return;
    const callback = node.arguments[index] as unknown;
    if (!isNode(callback)) return;
    const resolvedCallback = resolveCallback(callback as Expression);
    if (resolvedCallback != null) onCallback(resolvedCallback);
  };

  return {
    VariableDeclarator(node: VariableDeclarator): void {
      federationTracker.VariableDeclarator(node);
      if (node.id.type === "Identifier" && node.init != null) {
        bindings.set(node.id.name, node.init);
      }
    },

    FunctionDeclaration(
      node: Node & {
        type: "FunctionDeclaration";
        id: Identifier | null;
      },
    ): void {
      if (node.id != null) bindings.set(node.id.name, node);
    },

    CallExpression(node: CallExpression): void {
      pendingCalls.push(node);
    },

    "Program:exit"(): void {
      for (const node of pendingCalls) inspectCall(node);
    },
  };
}
