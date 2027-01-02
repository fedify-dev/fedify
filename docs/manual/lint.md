---
description: >-
  Fedify provides linting plugins for ESLint, Oxlint, and Deno Lint to help you
  catch common mistakes and enforce best practices when building federated
  server apps.
---

Linting
=======

_This package is available since Fedify 2.0.0._

> [!TIP]
> We highly recommend using the `@fedify/lint` package in your federated server
> app to catch common mistakes early and enforce best practices.

Fedify provides the [`@fedify/lint`] package, which includes lint rules
specifically designed for Fedify applications. It supports [ESLint],
[Oxlint], and [Deno Lint], so you can use it regardless of your
JavaScript/TypeScript runtime.

The plugin includes rules that check for:

 -  Proper actor ID configuration
 -  Required actor properties (inbox, outbox, followers, etc.)
 -  Correct URL patterns for actor collections
 -  Public key and assertion method requirements
 -  Collection filtering implementation
 -  Deprecated Deno KV adapter usage
 -  Dereferencing through `clone()` copies that drop portable-object
    verification

[`@fedify/lint`]: https://jsr.io/@fedify/lint
[ESLint]: https://eslint.org/
[Oxlint]: https://oxc.rs/docs/guide/usage/linter/
[Deno Lint]: https://docs.deno.com/runtime/reference/lint_plugins/


Installation
------------

::: code-group

~~~~ sh [npm]
npm add -D @fedify/lint
~~~~

~~~~ sh [pnpm]
pnpm add -D @fedify/lint
~~~~

~~~~ sh [Yarn]
yarn add -D @fedify/lint
~~~~

~~~~ sh [Bun]
bun add -D @fedify/lint
~~~~

~~~~ sh [Deno]
deno add jsr:@fedify/lint
~~~~

:::


ESLint
------

### Basic setup

Add the plugin to your ESLint configuration file (e.g., _eslint.config.ts_ or
_eslint.config.js_):

~~~~ typescript twoslash
import fedifyLint from "@fedify/lint";

// If your `createFederation` code is in `federation.ts` or `federation/**.ts`
export default fedifyLint;
~~~~

Or specify your own federation files:

~~~~ typescript twoslash
// @errors: 2304
import fedifyLint from "@fedify/lint";
// ---cut-before---
export default {
  ...fedifyLint,
  files: ["my-own-federation.ts"],
};
~~~~

If you use other ESLint configurations:

~~~~ typescript twoslash
// @errors: 2304
import fedifyLint from "@fedify/lint";
// ---cut-before---
export default [
  // otherConfig,
  fedifyLint,
];
~~~~

The default configuration applies recommended rules to files that match common
federation-related patterns (e.g., _federation.ts_, _federation/\*.ts_).

### Custom configuration

You can customize which files to lint and which rules to enable:

~~~~ typescript twoslash
import { plugin } from "@fedify/lint";

export default [{
  files: ["src/federation/**/*.ts"], // Your federation code location
  plugins: {
    "@fedify/lint": plugin,
  },
  rules: {
    "@fedify/lint/actor-id-required": "error",
    "@fedify/lint/actor-id-mismatch": "error",
    "@fedify/lint/actor-inbox-property-required": "warn",
    // ... other rules
  },
}];
~~~~

### Using configurations

The plugin provides two preset configurations:

#### Recommended (default)

Enables critical rules as errors and optional rules as warnings:

~~~~ typescript twoslash
import fedifyLint from "@fedify/lint";

export default fedifyLint;
~~~~

#### Strict

Enables all rules as errors:

~~~~ typescript twoslash
import { plugin } from "@fedify/lint";

export default [{
  files: ["**/*.ts"],
  ...plugin.configs.strict,
}];
~~~~

### Running ESLint

Set up your ESLint configuration as shown above and add a script to
_package.json_:

~~~~ jsonc
{
  "scripts": {
    "lint": "eslint ."
  }
}
~~~~

After setting up the configuration, run ESLint on your codebase:

::: code-group

~~~~ sh [npm]
npm run lint
~~~~

~~~~ sh [pnpm]
pnpm lint
~~~~

~~~~ sh [Yarn]
yarn lint
~~~~

~~~~ sh [Bun]
bun lint
~~~~

:::

Or run the linter directly via command line:

::: code-group

~~~~ sh [npm]
npx eslint .
~~~~

~~~~ sh [pnpm]
pnpx eslint .
~~~~

~~~~ sh [Yarn]
yarn eslint .
~~~~

~~~~ sh [Bun]
bunx eslint .
~~~~

:::


Oxlint
------

[Oxlint] is a fast Rust-based linter that supports ESLint-compatible JS
plugins. `@fedify/lint` exposes its rules through Oxlint's [JS plugin API]
via the `@fedify/lint/oxlint` subpath export.

> [!NOTE]
> Oxlint's JS plugin API is currently in alpha and not subject to semver.

[JS plugin API]: https://oxc.rs/docs/guide/usage/linter/writing-js-plugins.html

### Basic setup

Add the plugin to your _.oxlintrc.json_ via the `jsPlugins` field, then enable
the rules you want:

~~~~ json
{
  "$schema": "https://raw.githubusercontent.com/oxc-project/oxc/main/npm/oxlint/configuration_schema.json",
  "jsPlugins": ["@fedify/lint/oxlint"],
  "rules": {
    "@fedify/lint/actor-id-required": "error",
    "@fedify/lint/actor-id-mismatch": "error"
  }
}
~~~~

Rule IDs are namespaced under `@fedify/lint/`, matching the ESLint preset.

### Custom configuration

Each rule accepts `"error"`, `"warn"`, or `"off"`. Enable any subset listed in
the [*Rules* section](#rules) below:

~~~~ json
{
  "jsPlugins": ["@fedify/lint/oxlint"],
  "rules": {
    "@fedify/lint/actor-id-required": "error",
    "@fedify/lint/actor-id-mismatch": "error",
    "@fedify/lint/actor-inbox-property-required": "warn",
    "@fedify/lint/actor-outbox-property-required": "warn",
    "@fedify/lint/actor-followers-property-required": "warn",
    "@fedify/lint/actor-public-key-required": "warn",
    "@fedify/lint/actor-assertion-method-required": "warn",
    "@fedify/lint/collection-filtering-not-implemented": "warn"
  }
}
~~~~

### Running Oxlint

Add a script to _package.json_:

~~~~ jsonc
{
  "scripts": {
    "lint": "oxlint ."
  }
}
~~~~

Then run the linter:

::: code-group

~~~~ sh [npm]
npm run lint
~~~~

~~~~ sh [pnpm]
pnpm lint
~~~~

~~~~ sh [Yarn]
yarn lint
~~~~

~~~~ sh [Bun]
bun lint
~~~~

:::

Or invoke Oxlint directly:

::: code-group

~~~~ sh [npm]
npx oxlint .
~~~~

~~~~ sh [pnpm]
pnpx oxlint .
~~~~

~~~~ sh [Yarn]
yarn oxlint .
~~~~

~~~~ sh [Bun]
bunx oxlint .
~~~~

:::


Deno Lint
---------

### Basic setup

Add the plugin to your _deno.json_ configuration file:

~~~~ json
{
  "lint": {
    "plugins": ["jsr:@fedify/lint"]
  }
}
~~~~

Listing the plugin enables every rule it provides, and Deno Lint reports all of
them as errors.  Plugin rules have no recommended subset and no severity
levels: those concepts exist for Deno's own built-in rules, not for rules that
come from a plugin.

### Turning rules off

Rule IDs in *deno.json* are prefixed with the plugin's name, `fedify-lint`,
which is what `deno lint` prints in its diagnostics.  This differs from the
ESLint and Oxlint plugins, where the prefix is the package name,
`@fedify/lint`.

`rules.exclude` is the only setting that applies to plugin rules.  List the
rules you do not want, one ID at a time:

~~~~ json
{
  "lint": {
    "plugins": ["jsr:@fedify/lint"],
    "rules": {
      "exclude": [
        "fedify-lint/actor-featured-property-required",
        "fedify-lint/actor-liked-property-required"
      ]
    }
  }
}
~~~~

`rules.tags` and `rules.include` select among Deno's built-in rules and leave
plugin rules untouched, so neither can be used to enable a subset of this
plugin.  Excluding the plugin's name on its own does not work either; each rule
has to be named.

### Running Deno Lint

After setting up the configuration, run Deno's linter:

~~~~ sh
deno lint
~~~~

You can also specify which files to lint:

~~~~ sh
deno lint federation.ts
deno lint src/federation/
~~~~


Rules
-----

### `actor-id-required`

Ensures all actors have an `id` property in the actor dispatcher.

**When this rule applies:**
The actor dispatcher returns a `Person`, `Organization`, `Group`, `Application`,
or `Service` object without an `id` property.

**Why it matters:**
Every ActivityPub actor must have a unique identifier (ID) to be discoverable
and to receive activities from other servers.

~~~~ typescript twoslash
// @noErrors: 2345
import { createFederation } from "@fedify/fedify";
import { Person } from "@fedify/vocab";
const federation = createFederation<void>({ kv: null as any });
// ---cut-before---
// ❌ Bad: Missing id property
federation.setActorDispatcher("/users/{identifier}", (ctx, identifier) => {
  return new Person({
    name: "John Doe",  // No id!
  });
});

// ✅ Good: Include id property
federation.setActorDispatcher("/users/{identifier}", (ctx, identifier) => {
  return new Person({
    id: ctx.getActorUri(identifier),
    name: "John Doe",
  });
});
~~~~

### `actor-id-mismatch`

Validates that actor IDs match the expected URI from `Context.getActorUri()`.

**When this rule applies:**
The `id` property is set to a value other than `ctx.getActorUri(identifier)`,
such as a hardcoded URL string, `new URL(...)`, or a different context method.

**Why it matters:**
Using the wrong URI for the actor ID can cause federation issues.  Other servers
won't be able to properly verify the actor's identity or send activities to it.

~~~~ typescript twoslash
// @noErrors: 2345
import { createFederation } from "@fedify/fedify";
import { Person } from "@fedify/vocab";
const federation = createFederation<void>({ kv: null as any });
// ---cut-before---
// ❌ Bad: Using hardcoded URL
federation.setActorDispatcher("/users/{identifier}", (ctx, identifier) => {
  return new Person({
    id: new URL(`https://example.com/users/${identifier}`),
    name: "John Doe",
  });
});

// ❌ Bad: Using wrong context method
federation.setActorDispatcher("/users/{identifier}", (ctx, identifier) => {
  return new Person({
    id: ctx.getFollowersUri(identifier),  // Wrong method!
    name: "John Doe",
  });
});

// ✅ Good: Use ctx.getActorUri()
federation.setActorDispatcher("/users/{identifier}", (ctx, identifier) => {
  return new Person({
    id: ctx.getActorUri(identifier),
    name: "John Doe",
  });
});
~~~~

### `actor-public-key-required`

Ensures actors have public keys for [HTTP Signatures].

**When this rule applies:**
The actor dispatcher is chained with `setKeyPairsDispatcher()`, but the actor
object doesn't include a `publicKey` or `publicKeys` property.

**Why it matters:**
HTTP Signatures are used to verify the authenticity of activities.  Without
a public key, other servers cannot verify that activities sent by your actor
are legitimate.

~~~~ typescript twoslash
// @noErrors: 2345
import { createFederation } from "@fedify/fedify";
import { Person } from "@fedify/vocab";
const federation = createFederation<void>({ kv: null as any });
// ---cut-before---
// ❌ Bad: Missing publicKey when setKeyPairsDispatcher is configured
federation
  .setActorDispatcher("/users/{identifier}", async (ctx, identifier) => {
    return new Person({
      id: ctx.getActorUri(identifier),
      name: "John Doe",
      // Missing publicKey!
    });
  })
  .setKeyPairsDispatcher(async (ctx, identifier) => {
    // Returns key pairs...
    return [];
  });

// ✅ Good: Include publicKey from key pairs dispatcher
federation
  .setActorDispatcher("/users/{identifier}", async (ctx, identifier) => {
    const keyPairs = await ctx.getActorKeyPairs(identifier);
    return new Person({
      id: ctx.getActorUri(identifier),
      name: "John Doe",
      publicKey: keyPairs[0].cryptographicKey,
    });
  })
  .setKeyPairsDispatcher(async (ctx, identifier) => {
    // Returns key pairs...
    return [];
  });
~~~~

[HTTP Signatures]: ./send.md#http-signatures

### `actor-assertion-method-required`

Validates that actors have assertion methods for [Object Integrity Proofs].

**When this rule applies:**
The actor dispatcher is chained with `setKeyPairsDispatcher()`, but the actor
object doesn't include an `assertionMethod` property.

**Why it matters:**
Object Integrity Proofs use assertion methods to cryptographically sign
activities.  This provides an additional layer of security beyond HTTP
Signatures.

~~~~ typescript twoslash
// @noErrors: 2345
import { createFederation } from "@fedify/fedify";
import { Person } from "@fedify/vocab";
const federation = createFederation<void>({ kv: null as any });
// ---cut-before---
// ❌ Bad: Missing assertionMethod when setKeyPairsDispatcher is configured
federation
  .setActorDispatcher("/users/{identifier}", async (ctx, identifier) => {
    const keyPairs = await ctx.getActorKeyPairs(identifier);
    return new Person({
      id: ctx.getActorUri(identifier),
      name: "John Doe",
      publicKey: keyPairs[0].cryptographicKey,
      // Missing assertionMethod!
    });
  })
  .setKeyPairsDispatcher(async (ctx, identifier) => {
    // Returns key pairs...
    return [];
  });

// ✅ Good: Include assertionMethod from key pairs dispatcher
federation
  .setActorDispatcher("/users/{identifier}", async (ctx, identifier) => {
    const keyPairs = await ctx.getActorKeyPairs(identifier);
    return new Person({
      id: ctx.getActorUri(identifier),
      name: "John Doe",
      publicKey: keyPairs[0].cryptographicKey,
      assertionMethod: keyPairs[0].multikey,
    });
  })
  .setKeyPairsDispatcher(async (ctx, identifier) => {
    // Returns key pairs...
    return [];
  });
~~~~

[Object Integrity Proofs]: ./send.md#object-integrity-proofs

### `actor-preferred-username-required`

*This rule is introduced in Fedify 2.4.0.*

Ensures actors have a `preferredUsername` property.

**When this rule applies:**
The actor dispatcher is configured with `setActorDispatcher()`, but the actor
object doesn't include a `preferredUsername` property.

**Why it matters:**
Most fediverse software expects actors to expose a stable
`preferredUsername`.  Omitting it tends to make remote display, search, and
profile rendering worse, even though Fedify itself doesn't require it.

~~~~ typescript twoslash
// @noErrors: 2345
import { createFederation } from "@fedify/fedify";
import { Person } from "@fedify/vocab";
const federation = createFederation<void>({ kv: null as any });
// ---cut-before---
// ❌ Bad: Missing preferredUsername property
federation.setActorDispatcher("/users/{identifier}", (ctx, identifier) => {
  return new Person({
    id: ctx.getActorUri(identifier),
    name: "John Doe",  // No preferredUsername!
  });
});

// ✅ Good: Include preferredUsername property
federation.setActorDispatcher("/users/{identifier}", (ctx, identifier) => {
  return new Person({
    id: ctx.getActorUri(identifier),
    preferredUsername: identifier,
    name: "John Doe",
  });
});
~~~~

### `actor-profile-url-required`

*This rule is introduced in Fedify 2.5.0.*

Recommends that actors include a `url` property pointing to their
human-readable profile page.

**When this rule applies:**
The actor dispatcher is configured with `setActorDispatcher()`, but the actor
object doesn't include a `url` or `urls` property, or sets it to `null`,
`undefined`, or an empty `urls` array.  Unlike `id`, there is no expected
`Context` getter to compare against, so any URL is accepted.

**Why it matters:**
Remote fediverse software uses the actor's `url` as the link to its
human-readable profile page, both in WebFinger responses and in remote user
interfaces.  Omitting it makes those links less useful, even though the actor
document itself is still valid.  Fedify does not require this property, so the
rule is a recommendation rather than a protocol check.

~~~~ typescript twoslash
// @noErrors: 2345
import { createFederation } from "@fedify/fedify";
import { Person } from "@fedify/vocab";
const federation = createFederation<void>({ kv: null as any });
// ---cut-before---
// ❌ Bad: Missing url property
federation.setActorDispatcher("/users/{identifier}", (ctx, identifier) => {
  return new Person({
    id: ctx.getActorUri(identifier),
    preferredUsername: identifier,
    name: "John Doe",  // No url!
  });
});

// ✅ Good: Include a profile URL
federation.setActorDispatcher("/users/{identifier}", (ctx, identifier) => {
  return new Person({
    id: ctx.getActorUri(identifier),
    preferredUsername: identifier,
    url: new URL(`/@${identifier}`, ctx.origin),
    name: "John Doe",
  });
});

// ✅ Good: The plural initializer is accepted too
federation.setActorDispatcher("/users/{identifier}", (ctx, identifier) => {
  return new Person({
    id: ctx.getActorUri(identifier),
    preferredUsername: identifier,
    urls: [new URL(`/@${identifier}`, ctx.origin)],
    name: "John Doe",
  });
});
~~~~

An instance actor branch such as `new Application({...})` is checked the same
way.  Give it a `url` that serves a human-readable page, such as a site root.
Only use the actor URI itself when that URI also serves HTML, because WebFinger
advertises `url` as the profile page.  Exclude the rule where no profile page
exists.

> [!NOTE]
> Deno Lint reports plugin rules as errors and has no warning level, so this
> rule fails `deno lint` rather than warning.  Deno projects generated by
> `fedify init` exclude `fedify-lint/actor-profile-url-required` because the
> default scaffold has no profile page.  If you add one and want the
> recommendation, remove that rule from `lint.rules.exclude`.

### `actor-inbox-property-required`

Ensures `inbox` is defined when `setInboxListeners()` is configured.

**When this rule applies:**
You've called `federation.setInboxListeners()` to handle incoming activities,
but the actor object doesn't include an `inbox` property.

**Why it matters:**
The inbox URL tells other servers where to send activities to your actor.
Without it, your actor cannot receive follow requests, mentions, or any other
activities.

~~~~ typescript twoslash
// @noErrors: 2345
import { createFederation } from "@fedify/fedify";
import { Person } from "@fedify/vocab";
const federation = createFederation<void>({ kv: null as any });
// ---cut-before---
// ❌ Bad: Missing inbox when setInboxListeners is configured
federation.setActorDispatcher("/users/{identifier}", (ctx, identifier) => {
  return new Person({
    id: ctx.getActorUri(identifier),
    name: "John Doe",
    // Missing inbox!
  });
});

federation.setInboxListeners("/users/{identifier}/inbox", "/inbox");

// ✅ Good: Include inbox property
federation.setActorDispatcher("/users/{identifier}", (ctx, identifier) => {
  return new Person({
    id: ctx.getActorUri(identifier),
    name: "John Doe",
    inbox: ctx.getInboxUri(identifier),
  });
});

federation.setInboxListeners("/users/{identifier}/inbox", "/inbox");
~~~~

### `actor-inbox-property-mismatch`

Validates that the `inbox` URI is set using `ctx.getInboxUri(identifier)`.

**When this rule applies:**
The `inbox` property is set to a value other than `ctx.getInboxUri(identifier)`.

**Why it matters:**
The inbox URI must match the path configured in `setInboxListeners()`.  Using
a different URI will cause incoming activities to fail.

~~~~ typescript twoslash
// @noErrors: 2345
import { createFederation } from "@fedify/fedify";
import { Person } from "@fedify/vocab";
const federation = createFederation<void>({ kv: null as any });
// ---cut-before---
// ❌ Bad: Using hardcoded URL
federation.setActorDispatcher("/users/{identifier}", (ctx, identifier) => {
  return new Person({
    id: ctx.getActorUri(identifier),
    inbox: new URL(`https://example.com/inbox/${identifier}`),  // Wrong!
  });
});

// ✅ Good: Use ctx.getInboxUri()
federation.setActorDispatcher("/users/{identifier}", (ctx, identifier) => {
  return new Person({
    id: ctx.getActorUri(identifier),
    inbox: ctx.getInboxUri(identifier),
  });
});
~~~~

### `actor-outbox-property-required`

Ensures `outbox` is defined when `setOutboxDispatcher()` is configured.

**When this rule applies:**
You've called `federation.setOutboxDispatcher()` to serve the actor's outbox,
but the actor object doesn't include an `outbox` property.

**Why it matters:**
The outbox URL allows other servers and users to view the actor's published
activities.  It's part of the standard ActivityPub actor profile.

~~~~ typescript twoslash
// @noErrors: 2345
import { createFederation } from "@fedify/fedify";
import { Person } from "@fedify/vocab";
const federation = createFederation<void>({ kv: null as any });
// ---cut-before---
// ❌ Bad: Missing outbox when setOutboxDispatcher is configured
federation.setActorDispatcher("/users/{identifier}", (ctx, identifier) => {
  return new Person({
    id: ctx.getActorUri(identifier),
    // Missing outbox!
  });
});

federation.setOutboxDispatcher(
  "/users/{identifier}/outbox",
  (ctx, identifier) => ({ items: [] })
);

// ✅ Good: Include outbox property
federation.setActorDispatcher("/users/{identifier}", (ctx, identifier) => {
  return new Person({
    id: ctx.getActorUri(identifier),
    outbox: ctx.getOutboxUri(identifier),
  });
});
~~~~

### `actor-outbox-property-mismatch`

Validates that the `outbox` URI is set using `ctx.getOutboxUri(identifier)`.

**When this rule applies:**
The `outbox` property is set to a value other than
`ctx.getOutboxUri(identifier)`.

**Why it matters:**
The outbox URI must match the path configured in `setOutboxDispatcher()`.

~~~~ typescript twoslash
// @noErrors: 2345
import { createFederation } from "@fedify/fedify";
import { Person } from "@fedify/vocab";
const federation = createFederation<void>({ kv: null as any });
// ---cut-before---
// ❌ Bad: Using wrong context method
federation.setActorDispatcher("/users/{identifier}", (ctx, identifier) => {
  return new Person({
    id: ctx.getActorUri(identifier),
    outbox: ctx.getInboxUri(identifier),  // Wrong method!
  });
});

// ✅ Good: Use ctx.getOutboxUri()
federation.setActorDispatcher("/users/{identifier}", (ctx, identifier) => {
  return new Person({
    id: ctx.getActorUri(identifier),
    outbox: ctx.getOutboxUri(identifier),
  });
});
~~~~

### `outbox-listener-delivery-required`

Warns when an outbox listener body does not deliver the posted activity with
`ctx.sendActivity()` or `ctx.forwardActivity()`.

**When this rule applies:**
You've registered an outbox listener with `setOutboxListeners()`, and the rule
can show that no path through the listener body calls either delivery method.
It follows the listener's own control flow (`if`/`else`, `try`/`catch`,
`switch`, loops), so a delivery call that sits in a dead branch, after an
unconditional `return`, or in a function that is never used does not count.

The rule reports only when it can account for every delivery call it can see
and show that each one does not run.  When it cannot tell, it stays quiet: a
missed warning is the safe direction, while a warning on code that delivers is
not.  In practice:

 -  A function held under a name counts as used as soon as that name is
    mentioned anywhere in code that runs, however it is mentioned: called,
    passed to another function, aliased, destructured from an object, or
    reached through an array or a wrapper call.  The rule does not follow the
    value any further, so a function that is only logged or stored, and never
    called, is not reported.
 -  An inline callback counts wherever it is passed, since the rule cannot show
    that the receiving call never runs it.
 -  The rule also follows calls to helpers declared in the same file when
    the listener passes its context to them.  Helpers in another module
    are not followed.
 -  A function assigned to an enclosing object inside a local setup helper is
    not followed back to the caller.  Even if `setup()` installs
    `target.deliver` before `await target.deliver()`, the rule may still report
    missing delivery.  Define and call the delivery helper directly in the
    listener body to avoid this false report.

**Why it matters:**
Fedify does not federate client-to-server outbox posts automatically.  If your
application intends to deliver a posted activity, the listener must choose an
explicit delivery path, and that path must actually run.

The rule checks that a delivery call exists and can run, not that the delivery
completes, so a listener it accepts is not guaranteed to federate.  A delivery
call that is never awaited is not reported here; the
[`outbox-listener-delivery-not-awaited`](#outbox-listener-delivery-not-awaited)
rule checks for that.

~~~~ typescript twoslash
// @noErrors: 2345
import { createFederation, type OutboxContext } from "@fedify/fedify";
import { Activity } from "@fedify/vocab";
const federation = createFederation<void>({ kv: null as any });
// ---cut-before---
// ❌ Bad: Listener stores the activity locally but never federates it
federation
  .setOutboxListeners("/users/{identifier}/outbox")
  .on(Activity, async (ctx, activity) => {
    console.log(ctx.identifier, activity.id?.href);
  });

// ❌ Bad: The delivery call is unreachable dead code
federation
  .setOutboxListeners("/users/{identifier}/outbox")
  .on(Activity, async (ctx, activity) => {
    if (activity.id == null) return;
    return;
    await ctx.sendActivity(
      { identifier: ctx.identifier },
      "followers",
      activity,
    );
  });

// ✅ Good: Listener federates explicitly
federation
  .setOutboxListeners("/users/{identifier}/outbox")
  .on(Activity, async (ctx, activity) => {
    await ctx.sendActivity(
      { identifier: ctx.identifier },
      "followers",
      activity,
    );
  });

// ✅ Good: Listener forwards the original posted payload explicitly
federation
  .setOutboxListeners("/users/{identifier}/outbox")
  .on(Activity, async (ctx) => {
    await ctx.forwardActivity(
      { identifier: ctx.identifier },
      "followers",
    );
  });

// ✅ Good: Delivery happens inside a helper that is actually called
federation
  .setOutboxListeners("/users/{identifier}/outbox")
  .on(Activity, async (ctx, activity) => {
    async function deliver() {
      await ctx.sendActivity(
        { identifier: ctx.identifier },
        "followers",
        activity,
      );
    }
    await deliver();
  });

// ✅ Good: A helper reached through a destructured property still counts
federation
  .setOutboxListeners("/users/{identifier}/outbox")
  .on(Activity, async (ctx, activity) => {
    const handlers = {
      deliver: () =>
        ctx.sendActivity({ identifier: ctx.identifier }, "followers", activity),
    };
    const { deliver } = handlers;
    await deliver();
  });

// ✅ Good: A called helper in the same file also counts
async function deliverToFollowers(ctx: OutboxContext<void>, activity: Activity) {
  await ctx.sendActivity({ identifier: ctx.identifier }, "followers", activity);
}
federation.setOutboxListeners("/users/{identifier}/outbox")
  .on(Activity, async (ctx, activity) => {
    await deliverToFollowers(ctx, activity);
  });
~~~~

The rule follows direct calls to functions, function bindings, and
object-literal methods declared in the same file when the listener's context is
passed as an argument.  Helpers may call other helpers; recursive calls do not
cause the analysis to loop.  Declaring a module-level delivery helper without
calling it does not satisfy the rule.

A directly called local setup helper can replace a method on an enclosing
object with a delivery function before the listener calls that method.  The
rule checks that the setup call comes first and that both references name the
same object.  A helper that is not called, or that runs after the method call,
does not count as delivery.

This analysis does not follow imports or use type information.  A listener that
only calls a helper imported from another file still receives a warning.
Indirect calls through higher-order callbacks, class instances, and dynamically
selected properties are not resolved.

### `outbox-listener-delivery-not-awaited`

Warns when a listener or task handler calls `ctx.sendActivity()` or
`ctx.forwardActivity()` and lets the returned promise go without waiting for
it.  The rule keeps its original name for configuration compatibility, but it
covers inbox listeners and task handlers as well as outbox listeners.

::: info
This rule is available in ESLint and Oxlint, but not in Deno Lint: Deno turns on
every rule of a plugin as soon as the plugin is listed, and gives a project no
way to keep one off until it asks for it.  In ESLint, the *recommended*
configuration enables it as a warning and *strict* as an error.  In Oxlint,
enable it by name.
:::

**When this rule applies:**
You've registered an outbox or inbox listener with `setOutboxListeners()` or
`setInboxListeners()`, or a task handler with `defineTask()`, and it calls
`ctx.sendActivity()` or `ctx.forwardActivity()` in a way that drops the
returned promise.  The rule follows the promise from the call to where it ends
up.  A call counts as handled when its promise is awaited, returned, passed to
`Promise.all()` or `Promise.allSettled()`, or handed to a method named
`waitUntil()`.  A call is reported when its promise is discarded, including when
it is only kept in a variable that nothing else uses.

When it cannot tell where a promise goes, the rule stays quiet.  In practice:

 -  `void ctx.sendActivity(...)`, `Promise.race(...)` and `Promise.any(...)` are
    read as deliberate choices to stop waiting, and are not reported.  A
    `race()` or `any()` whose own result is dropped is still reported, and so is
    any other operator applied to a promise, such as `!` or `typeof`.  So is a
    promise used as the test of an `if` statement, a loop or a conditional
    expression, since a promise is always truthy and testing it waits for
    nothing.  A discarded `.catch()`, `.then()` or `.finally()` chain is
    reported, since a `.catch()` handles the error but does not wait.
 -  An array of promises, such as the result of `map()`, waits for nothing on
    its own, and neither does an object that holds a promise, such as
    `{ pending: ctx.sendActivity(...) }`.  Awaiting one, or returning it from
    the listener, is reported.  An array counts as handled once it reaches
    `Promise.all()` or one of its siblings, and either one counts as handled
    when it is kept in a variable that is mentioned again.
 -  An `async` callback that awaits a delivery is judged by where the callback
    goes, since its own promise is what carries the delivery.  `forEach()` drops
    that promise, so `inboxes.forEach(async (inbox) => { await ... })` is
    reported.  A callback that is invoked immediately, or given to `map()` or
    `then()`, is only as safe as the result of that call.  The same holds for a
    function passed by name, as in `inboxes.forEach(deliver)`.
 -  For a local helper that awaits or returns a delivery, the rule reports a
    bare `deliver();` call but not `await deliver();`.  A synchronous helper
    that consistently returns an array of delivery promises is followed to its
    call sites, including through other local helpers.  `await deliverAll();`,
    a bare `deliverAll();`, and returning that array from the listener are
    reported; use `await Promise.all(deliverAll())` to wait for the deliveries.
    An intermediate `await` preserves the array:
    `await Promise.all(await deliverAll())` and storing `await deliverAll()`
    for later aggregation are accepted. Arrays returned by synchronous
    `flatMap()` callbacks are followed through the flattened result. A named
    `forEach()` callback returning a delivery array is reported because
    `forEach()` discards it; a helper passed as `thisArg` is not invoked.
    Array inference accepts only local helpers with a single declaration and
    no reassignment.  The helper must be declared directly, using either a
    function declaration or a function-valued variable initializer.
    The rule resolves lexical bindings rather than grouping
    helpers by name.  It checks writes in all nested code, including unused
    functions and dead branches, without attempting to prove which writes
    execute.  A property write does not reassign its receiver.  Parameters,
    destructured initializers, aliases, and functions supplied by later
    assignments do not establish an array-returning helper.
    Mixed or unclassifiable returns stay quiet.
    The rule does not follow arrays returned by `async` helpers,
    recursive return chains, arrays returned through stored variables, or
    objects returned by helpers.
    These restrictions apply to the new array inference, not to independent
    completion-promise evidence from helpers that use `await` or `return` for
    a delivery.
 -  A promise passed to a function the rule does not know, such as
    `queue.push(...)` or `setTimeout(...)`, is left alone, since the rule cannot
    tell what that function does with it.
 -  The rule leans towards quiet where a name is only mentioned.  A stored
    promise counts as used when its variable is mentioned anywhere in the
    listener, even only in a dead branch or in a helper that is never called.  A
    helper that delivers counts as running once its name is mentioned, even if
    it is only stored or logged, so a bare delivery call inside it is still
    reported.
 -  As in `outbox-listener-delivery-required`, the rule reads only the callback
    body.  A delivery call in a helper that is declared outside the callback,
    or in another module, is not seen.
 -  A function assigned to an enclosing object inside a local setup helper is
    not followed back to the caller.  A dropped delivery promise inside that
    function may go unreported, even if the caller awaits the installed
    function.  Define and call the delivery helper directly in the callback
    body so that the rule can check it.

**Why it matters:**
`ctx.sendActivity()` returns a promise.  A listener that calls it without
waiting hands that promise to nobody, and the handler can return while delivery
is still in flight.  On a long-lived Node.js or Deno process this usually works
out.  On Cloudflare Workers, which Fedify supports through `@fedify/cfworkers`,
pending work is dropped once the response is returned, so the activity may never
leave.  Every `sendActivity()` example in [*Sending activities*](./send.md)
awaits the call.

This rule is separate from
[`outbox-listener-delivery-required`](#outbox-listener-delivery-required),
which asks whether a delivery call exists and can run, not whether anything
waits for it.

~~~~ typescript twoslash
// @noErrors: 2345
import { createFederation } from "@fedify/fedify";
import { Activity } from "@fedify/vocab";
import type { Recipient } from "@fedify/vocab";
const federation = createFederation<void>({ kv: null as any });
declare const recipients: Recipient[];
declare const executionCtx: { waitUntil(promise: Promise<unknown>): void };
// ---cut-before---
// ❌ Bad: The promise is dropped, so the activity can be lost
federation
  .setOutboxListeners("/users/{identifier}/outbox")
  .on(Activity, async (ctx, activity) => {
    ctx.sendActivity({ identifier: ctx.identifier }, "followers", activity);
  });

// ❌ Bad: forEach() discards what its callback returns
federation
  .setOutboxListeners("/users/{identifier}/outbox")
  .on(Activity, async (ctx, activity) => {
    recipients.forEach((recipient) =>
      ctx.sendActivity({ identifier: ctx.identifier }, recipient, activity)
    );
  });

// ✅ Good: The delivery is awaited
federation
  .setOutboxListeners("/users/{identifier}/outbox")
  .on(Activity, async (ctx, activity) => {
    await ctx.sendActivity({ identifier: ctx.identifier }, "followers", activity);
  });

// ✅ Good: Every delivery is awaited together
federation
  .setOutboxListeners("/users/{identifier}/outbox")
  .on(Activity, async (ctx, activity) => {
    await Promise.all(
      recipients.map((recipient) =>
        ctx.sendActivity({ identifier: ctx.identifier }, recipient, activity)
      ),
    );
  });

// ✅ Good: The runtime keeps the work alive after the response is returned
federation
  .setOutboxListeners("/users/{identifier}/outbox")
  .on(Activity, async (ctx, activity) => {
    executionCtx.waitUntil(
      ctx.sendActivity({ identifier: ctx.identifier }, "followers", activity),
    );
  });
~~~~

### `media-uploader-object-uri-required`

Warns when a `setMediaUploader()` callback returns a value that is not derived
from `ctx.getObjectUri()`.

**When this rule applies:**
You've registered a media uploader with `setMediaUploader()`, but its callback
never references `ctx.getObjectUri()`, so the returned `id`/`URL` probably does
not point at a registered object dispatcher route.

**Why it matters:**
The upload endpoint emits object IDs, but serving those IDs back as fetchable
ActivityStreams objects is the developer's job via `setObjectDispatcher()`.
Deriving the returned value from `ctx.getObjectUri()` keeps the emitted ID in
sync with a registered object dispatcher route.

~~~~ typescript twoslash
// @noErrors: 2345
import { createFederation } from "@fedify/fedify";
import { Image } from "@fedify/vocab";
const federation = createFederation<void>({ kv: null as any });
// ---cut-before---
// ❌ Bad: Returned id is a hard-coded URL, not from ctx.getObjectUri()
federation.setMediaUploader(
  "/users/{identifier}/media",
  async (ctx, identifier, file, object) => {
    return new Image({ id: new URL("https://example.com/media/1") });
  },
);

// ✅ Good: Returned id is derived from ctx.getObjectUri()
federation.setMediaUploader(
  "/users/{identifier}/media",
  async (ctx, identifier, file, object) => {
    return new Image({
      id: ctx.getObjectUri(Image, { uuid: "1" }),
      mediaType: file.type,
    });
  },
);
~~~~

### `media-uploader-authorization-required`

Warns when `setMediaUploader()` is registered without an `.authorize()` hook.

**When this rule applies:**
You've called `federation.setMediaUploader()` but never chained (or otherwise
called) `.authorize()` on the returned setter.

**Why it matters:**
Without an authorize hook, the upload endpoint accepts uploads from anyone who
can reach the URL.  For an endpoint that stores files, that is a serious abuse,
denial-of-service, and storage-cost risk, so `.authorize()` should be
configured unless a public upload endpoint is genuinely intended.

~~~~ typescript twoslash
// @noErrors: 2345
import { createFederation } from "@fedify/fedify";
import { Image } from "@fedify/vocab";
const federation = createFederation<void>({ kv: null as any });
// ---cut-before---
// ❌ Bad: No authorize() hook, so anyone can upload
federation.setMediaUploader(
  "/users/{identifier}/media",
  async (ctx, identifier, file, object) =>
    ctx.getObjectUri(Image, { uuid: "1" }),
);

// ✅ Good: Protected with authorize()
federation
  .setMediaUploader(
    "/users/{identifier}/media",
    async (ctx, identifier, file, object) =>
      ctx.getObjectUri(Image, { uuid: "1" }),
  )
  .authorize(async (ctx, identifier) => {
    return ctx.request.headers.get("authorization") === `Bearer ${identifier}`;
  });
~~~~

### `actor-followers-property-required`

Ensures `followers` is defined when `setFollowersDispatcher()` is configured.

**When this rule applies:**
You've called `federation.setFollowersDispatcher()` to serve the actor's
followers collection, but the actor object doesn't include a `followers`
property.

**Why it matters:**
The followers URL allows other servers to discover who follows this actor,
which is important for activity delivery and social graph discovery.

~~~~ typescript twoslash
// @noErrors: 2345
import { createFederation } from "@fedify/fedify";
import { Person } from "@fedify/vocab";
const federation = createFederation<void>({ kv: null as any });
// ---cut-before---
// ❌ Bad: Missing followers when setFollowersDispatcher is configured
federation.setActorDispatcher("/users/{identifier}", (ctx, identifier) => {
  return new Person({
    id: ctx.getActorUri(identifier),
    // Missing followers!
  });
});

federation.setFollowersDispatcher(
  "/users/{identifier}/followers",
  (ctx, identifier) => ({ items: [] })
);

// ✅ Good: Include followers property
federation.setActorDispatcher("/users/{identifier}", (ctx, identifier) => {
  return new Person({
    id: ctx.getActorUri(identifier),
    followers: ctx.getFollowersUri(identifier),
  });
});
~~~~

### `actor-followers-property-mismatch`

Validates that the `followers` URI is set using
`ctx.getFollowersUri(identifier)`.

**When this rule applies:**
The `followers` property is set to a value other than
`ctx.getFollowersUri(identifier)`.

**Why it matters:**
The followers URI must match the path configured in `setFollowersDispatcher()`.

~~~~ typescript twoslash
// @noErrors: 2345
import { createFederation } from "@fedify/fedify";
import { Person } from "@fedify/vocab";
const federation = createFederation<void>({ kv: null as any });
// ---cut-before---
// ❌ Bad: Using wrong context method
federation.setActorDispatcher("/users/{identifier}", (ctx, identifier) => {
  return new Person({
    id: ctx.getActorUri(identifier),
    followers: ctx.getFollowingUri(identifier),  // Wrong method!
  });
});

// ✅ Good: Use ctx.getFollowersUri()
federation.setActorDispatcher("/users/{identifier}", (ctx, identifier) => {
  return new Person({
    id: ctx.getActorUri(identifier),
    followers: ctx.getFollowersUri(identifier),
  });
});
~~~~

### `actor-following-property-required`

Ensures `following` is defined when `setFollowingDispatcher()` is configured.

**When this rule applies:**
You've called `federation.setFollowingDispatcher()` to serve the actor's
following collection, but the actor object doesn't include a `following`
property.

**Why it matters:**
The following URL allows other servers to discover who this actor follows.

~~~~ typescript twoslash
// @noErrors: 2345
import { createFederation } from "@fedify/fedify";
import { Person } from "@fedify/vocab";
const federation = createFederation<void>({ kv: null as any });
// ---cut-before---
// ❌ Bad: Missing following when setFollowingDispatcher is configured
federation.setActorDispatcher("/users/{identifier}", (ctx, identifier) => {
  return new Person({
    id: ctx.getActorUri(identifier),
    // Missing following!
  });
});

federation.setFollowingDispatcher(
  "/users/{identifier}/following",
  (ctx, identifier) => ({ items: [] })
);

// ✅ Good: Include following property
federation.setActorDispatcher("/users/{identifier}", (ctx, identifier) => {
  return new Person({
    id: ctx.getActorUri(identifier),
    following: ctx.getFollowingUri(identifier),
  });
});
~~~~

### `actor-following-property-mismatch`

Validates that the `following` URI is set using
`ctx.getFollowingUri(identifier)`.

**When this rule applies:**
The `following` property is set to a value other than
`ctx.getFollowingUri(identifier)`.

**Why it matters:**
The following URI must match the path configured in `setFollowingDispatcher()`.

~~~~ typescript twoslash
// @noErrors: 2345
import { createFederation } from "@fedify/fedify";
import { Person } from "@fedify/vocab";
const federation = createFederation<void>({ kv: null as any });
// ---cut-before---
// ❌ Bad: Using wrong context method
federation.setActorDispatcher("/users/{identifier}", (ctx, identifier) => {
  return new Person({
    id: ctx.getActorUri(identifier),
    following: ctx.getFollowersUri(identifier),  // Wrong method!
  });
});

// ✅ Good: Use ctx.getFollowingUri()
federation.setActorDispatcher("/users/{identifier}", (ctx, identifier) => {
  return new Person({
    id: ctx.getActorUri(identifier),
    following: ctx.getFollowingUri(identifier),
  });
});
~~~~

### `actor-liked-property-required`

Ensures `liked` is defined when `setLikedDispatcher()` is configured.

**When this rule applies:**
You've called `federation.setLikedDispatcher()` to serve the actor's liked
collection, but the actor object doesn't include a `liked` property.

**Why it matters:**
The liked URL allows other servers to discover what content this actor has
liked.

~~~~ typescript twoslash
// @noErrors: 2345
import { createFederation } from "@fedify/fedify";
import { Person } from "@fedify/vocab";
const federation = createFederation<void>({ kv: null as any });
// ---cut-before---
// ❌ Bad: Missing liked when setLikedDispatcher is configured
federation.setActorDispatcher("/users/{identifier}", (ctx, identifier) => {
  return new Person({
    id: ctx.getActorUri(identifier),
    // Missing liked!
  });
});

federation.setLikedDispatcher(
  "/users/{identifier}/liked",
  (ctx, identifier) => ({ items: [] })
);

// ✅ Good: Include liked property
federation.setActorDispatcher("/users/{identifier}", (ctx, identifier) => {
  return new Person({
    id: ctx.getActorUri(identifier),
    liked: ctx.getLikedUri(identifier),
  });
});
~~~~

### `actor-liked-property-mismatch`

Validates that the `liked` URI is set using `ctx.getLikedUri(identifier)`.

**When this rule applies:**
The `liked` property is set to a value other than `ctx.getLikedUri(identifier)`.

**Why it matters:**
The liked URI must match the path configured in `setLikedDispatcher()`.

~~~~ typescript twoslash
// @noErrors: 2345
import { createFederation } from "@fedify/fedify";
import { Person } from "@fedify/vocab";
const federation = createFederation<void>({ kv: null as any });
// ---cut-before---
// ❌ Bad: Using wrong context method
federation.setActorDispatcher("/users/{identifier}", (ctx, identifier) => {
  return new Person({
    id: ctx.getActorUri(identifier),
    liked: ctx.getFollowersUri(identifier),  // Wrong method!
  });
});

// ✅ Good: Use ctx.getLikedUri()
federation.setActorDispatcher("/users/{identifier}", (ctx, identifier) => {
  return new Person({
    id: ctx.getActorUri(identifier),
    liked: ctx.getLikedUri(identifier),
  });
});
~~~~

### `actor-featured-property-required`

Ensures `featured` is defined when `setFeaturedDispatcher()` is configured.

**When this rule applies:**
You've called `federation.setFeaturedDispatcher()` to serve the actor's
featured/pinned posts collection, but the actor object doesn't include a
`featured` property.

**Why it matters:**
The featured URL allows other servers to discover the actor's pinned or
highlighted content (commonly shown at the top of a profile).

~~~~ typescript twoslash
// @noErrors: 2345
import { createFederation } from "@fedify/fedify";
import { Person } from "@fedify/vocab";
const federation = createFederation<void>({ kv: null as any });
// ---cut-before---
// ❌ Bad: Missing featured when setFeaturedDispatcher is configured
federation.setActorDispatcher("/users/{identifier}", (ctx, identifier) => {
  return new Person({
    id: ctx.getActorUri(identifier),
    // Missing featured!
  });
});

federation.setFeaturedDispatcher(
  "/users/{identifier}/featured",
  (ctx, identifier) => ({ items: [] })
);

// ✅ Good: Include featured property
federation.setActorDispatcher("/users/{identifier}", (ctx, identifier) => {
  return new Person({
    id: ctx.getActorUri(identifier),
    featured: ctx.getFeaturedUri(identifier),
  });
});
~~~~

### `actor-featured-property-mismatch`

Validates that the `featured` URI is set using
`ctx.getFeaturedUri(identifier)`.

**When this rule applies:**
The `featured` property is set to a value other than
`ctx.getFeaturedUri(identifier)`.

**Why it matters:**
The featured URI must match the path configured in `setFeaturedDispatcher()`.

~~~~ typescript twoslash
// @noErrors: 2345
import { createFederation } from "@fedify/fedify";
import { Person } from "@fedify/vocab";
const federation = createFederation<void>({ kv: null as any });
// ---cut-before---
// ❌ Bad: Using wrong context method
federation.setActorDispatcher("/users/{identifier}", (ctx, identifier) => {
  return new Person({
    id: ctx.getActorUri(identifier),
    featured: ctx.getFollowersUri(identifier),  // Wrong method!
  });
});

// ✅ Good: Use ctx.getFeaturedUri()
federation.setActorDispatcher("/users/{identifier}", (ctx, identifier) => {
  return new Person({
    id: ctx.getActorUri(identifier),
    featured: ctx.getFeaturedUri(identifier),
  });
});
~~~~

### `actor-featured-tags-property-required`

Ensures `featuredTags` is defined when `setFeaturedTagsDispatcher()` is
configured.

**When this rule applies:**
You've called `federation.setFeaturedTagsDispatcher()` to serve the actor's
featured hashtags collection, but the actor object doesn't include a
`featuredTags` property.

**Why it matters:**
The featuredTags URL allows other servers to discover the actor's featured
hashtags (commonly used for profile discovery).

~~~~ typescript twoslash
// @noErrors: 2345
import { createFederation } from "@fedify/fedify";
import { Person } from "@fedify/vocab";
const federation = createFederation<void>({ kv: null as any });
// ---cut-before---
// ❌ Bad: Missing featuredTags when setFeaturedTagsDispatcher is configured
federation.setActorDispatcher("/users/{identifier}", (ctx, identifier) => {
  return new Person({
    id: ctx.getActorUri(identifier),
    // Missing featuredTags!
  });
});

federation.setFeaturedTagsDispatcher(
  "/users/{identifier}/tags",
  (ctx, identifier) => ({ items: [] })
);

// ✅ Good: Include featuredTags property
federation.setActorDispatcher("/users/{identifier}", (ctx, identifier) => {
  return new Person({
    id: ctx.getActorUri(identifier),
    featuredTags: ctx.getFeaturedTagsUri(identifier),
  });
});
~~~~

### `actor-featured-tags-property-mismatch`

Validates that the `featuredTags` URI is set using
`ctx.getFeaturedTagsUri(identifier)`.

**When this rule applies:**
The `featuredTags` property is set to a value other than
`ctx.getFeaturedTagsUri(identifier)`.

**Why it matters:**
The featuredTags URI must match the path configured in
`setFeaturedTagsDispatcher()`.

~~~~ typescript twoslash
// @noErrors: 2345
import { createFederation } from "@fedify/fedify";
import { Person } from "@fedify/vocab";
const federation = createFederation<void>({ kv: null as any });
// ---cut-before---
// ❌ Bad: Using wrong context method
federation.setActorDispatcher("/users/{identifier}", (ctx, identifier) => {
  return new Person({
    id: ctx.getActorUri(identifier),
    featuredTags: ctx.getFollowersUri(identifier),  // Wrong method!
  });
});

// ✅ Good: Use ctx.getFeaturedTagsUri()
federation.setActorDispatcher("/users/{identifier}", (ctx, identifier) => {
  return new Person({
    id: ctx.getActorUri(identifier),
    featuredTags: ctx.getFeaturedTagsUri(identifier),
  });
});
~~~~

### `actor-shared-inbox-property-required`

Ensures `endpoints.sharedInbox` is defined when `setInboxListeners()` is
configured with a shared inbox path.

**When this rule applies:**
You've called `federation.setInboxListeners()` with a second parameter (shared
inbox path), but the actor object doesn't include an
`endpoints: new Endpoints({ sharedInbox: ... })` property.

**Why it matters:**
The shared inbox allows other servers to send activities to multiple actors
on your server with a single request, improving federation efficiency.

~~~~ typescript twoslash
// @noErrors: 2345
import { createFederation } from "@fedify/fedify";
import { Endpoints, Person } from "@fedify/vocab";
const federation = createFederation<void>({ kv: null as any });
// ---cut-before---
// ❌ Bad: Missing sharedInbox when setInboxListeners has shared inbox path
federation.setActorDispatcher("/users/{identifier}", (ctx, identifier) => {
  return new Person({
    id: ctx.getActorUri(identifier),
    inbox: ctx.getInboxUri(identifier),
    // Missing endpoints.sharedInbox!
  });
});

federation.setInboxListeners("/users/{identifier}/inbox", "/inbox");

// ✅ Good: Include endpoints.sharedInbox
federation.setActorDispatcher("/users/{identifier}", (ctx, identifier) => {
  return new Person({
    id: ctx.getActorUri(identifier),
    inbox: ctx.getInboxUri(identifier),
    endpoints: new Endpoints({
      sharedInbox: ctx.getInboxUri(),
    }),
  });
});
~~~~

### `actor-shared-inbox-property-mismatch`

Validates that `endpoints.sharedInbox` is set using `ctx.getInboxUri()` (without
identifier).

**When this rule applies:**
The `endpoints.sharedInbox` property is set to a value other than
`ctx.getInboxUri()` (called without arguments for the shared inbox).

**Why it matters:**
The shared inbox URI must match the shared inbox path configured in
`setInboxListeners()`.

~~~~ typescript twoslash
// @noErrors: 2345
import { createFederation } from "@fedify/fedify";
import { Endpoints, Person } from "@fedify/vocab";
const federation = createFederation<void>({ kv: null as any });
// ---cut-before---
// ❌ Bad: Using getInboxUri with identifier for shared inbox
federation.setActorDispatcher("/users/{identifier}", (ctx, identifier) => {
  return new Person({
    id: ctx.getActorUri(identifier),
    inbox: ctx.getInboxUri(identifier),
    endpoints: new Endpoints({
      sharedInbox: ctx.getInboxUri(identifier),  // Wrong! Should be no args
    }),
  });
});

// ✅ Good: Use ctx.getInboxUri() without arguments
federation.setActorDispatcher("/users/{identifier}", (ctx, identifier) => {
  return new Person({
    id: ctx.getActorUri(identifier),
    inbox: ctx.getInboxUri(identifier),
    endpoints: new Endpoints({
      sharedInbox: ctx.getInboxUri(),  // No identifier for shared inbox
    }),
  });
});
~~~~

### `actor-upload-media-property-required`

Ensures `endpoints.uploadMedia` is defined when `setMediaUploader()` is
configured.

**When this rule applies:**
You've called `federation.setMediaUploader()`, but the actor object doesn't
advertise the endpoint under an
`endpoints: new Endpoints({ uploadMedia: ... })` property.

**Why it matters:**
Registering a media uploader does not by itself expose the endpoint to clients.
Advertising it under `endpoints.uploadMedia` is what lets clients discover where
to upload media.

~~~~ typescript twoslash
// @noErrors: 2345
import { createFederation } from "@fedify/fedify";
import { Endpoints, Person } from "@fedify/vocab";
const federation = createFederation<void>({ kv: null as any });
// ---cut-before---
// ❌ Bad: Missing endpoints.uploadMedia when a media uploader is registered
federation.setActorDispatcher("/users/{identifier}", (ctx, identifier) => {
  return new Person({
    id: ctx.getActorUri(identifier),
    // Missing endpoints.uploadMedia!
  });
});

federation.setMediaUploader(
  "/users/{identifier}/media",
  async (ctx, identifier, file, object) =>
    ctx.getObjectUri(Person, { uuid: "1" }),
);

// ✅ Good: Advertise endpoints.uploadMedia
federation.setActorDispatcher("/users/{identifier}", (ctx, identifier) => {
  return new Person({
    id: ctx.getActorUri(identifier),
    endpoints: new Endpoints({
      uploadMedia: ctx.getMediaUploaderUri(identifier),
    }),
  });
});
~~~~

### `actor-upload-media-property-mismatch`

Validates that `endpoints.uploadMedia` is set using
`ctx.getMediaUploaderUri(identifier)`.

**When this rule applies:**
The `endpoints.uploadMedia` property is set to a value other than
`ctx.getMediaUploaderUri(identifier)`.

**Why it matters:**
The advertised upload endpoint URI must match the path configured in
`setMediaUploader()`, or clients will upload to the wrong URL.

~~~~ typescript twoslash
// @noErrors: 2345
import { createFederation } from "@fedify/fedify";
import { Endpoints, Person } from "@fedify/vocab";
const federation = createFederation<void>({ kv: null as any });
// ---cut-before---
// ❌ Bad: Using a hard-coded URL for the upload endpoint
federation.setActorDispatcher("/users/{identifier}", (ctx, identifier) => {
  return new Person({
    id: ctx.getActorUri(identifier),
    endpoints: new Endpoints({
      uploadMedia: new URL("https://example.com/upload"),  // Wrong!
    }),
  });
});

// ✅ Good: Use ctx.getMediaUploaderUri(identifier)
federation.setActorDispatcher("/users/{identifier}", (ctx, identifier) => {
  return new Person({
    id: ctx.getActorUri(identifier),
    endpoints: new Endpoints({
      uploadMedia: ctx.getMediaUploaderUri(identifier),
    }),
  });
});
~~~~

### `collection-filtering-not-implemented`

Warns when collection dispatchers don't implement filtering.

**When this rule applies:**
The `setFollowersDispatcher()` callback function has fewer than 4 parameters
(missing the `filter` parameter).

> [!NOTE]
> Currently, this rule only checks `setFollowersDispatcher()`.  Other collection
> dispatchers may be added in the future.

**Why it matters:**
Collection filtering allows clients to request specific subsets of a collection,
reducing response payload sizes and improving performance.  Without filtering,
large collections could cause performance issues.

For more information, see the [*Filtering by server*] section in the
collections manual.

~~~~ typescript twoslash
// @noErrors: 2345
import { createFederation } from "@fedify/fedify";
const federation = createFederation<void>({ kv: null as any });
// ---cut-before---
// ❌ Bad: Missing filter parameter
federation.setFollowersDispatcher(
  "/users/{identifier}/followers",
  async (ctx, identifier, cursor) => {  // Only 3 parameters!
    return { items: [] };
  }
);

// ✅ Good: Include filter parameter (4th parameter)
federation.setFollowersDispatcher(
  "/users/{identifier}/followers",
  async (ctx, identifier, cursor, filter) => {
    // Use filter to handle filtering requests
    return { items: [] };
  }
);
~~~~

[*Filtering by server*]: ./collections.md#filtering-by-server

### `raw-property-iri-invalid`

Warns when statically known property IRIs passed to `getRawPropertyValues()`,
`getRawPropertyValue()`, `withRawProperty()`, or `withRawProperties()` are
invalid or use a scheme other than `http:`/`https:`.  Named imports, aliases,
and namespace imports are supported; shadowed local bindings are ignored.
See
[*Reading unsupported properties*](./vocab.md#reading-unsupported-properties)
and [*Writing raw properties*](./vocab.md#writing-raw-properties) for these
functions.

Raw-property helpers require full IRIs.  Empty strings, JSON-LD keywords,
blank node identifiers, bare terms, relative references, and other invalid
IRI strings throw `TypeError` at runtime.  IRIs with other schemes are
accepted at runtime but both log a warning and trigger this rule: compact
IRIs such as `as:content` are looked up literally, and prefixes are never
expanded.  For well-known prefixes, the report includes the full IRI, which
ESLint also offers as an editor suggestion.

~~~~ typescript
import {
  getRawPropertyValues,
  withRawProperties,
  withRawProperty,
} from "@fedify/vocab";

// Reported: a bare term throws TypeError.
await getRawPropertyValues(note, "content");

// Reported: a compact IRI is looked up literally.
await getRawPropertyValues(note, "as:content");

// Use the full property IRI.
await getRawPropertyValues(note, "https://www.w3.org/ns/activitystreams#content");

// Writer arguments and explicit batch keys are checked too.
await withRawProperty(note, "as:content", [{ "@value": "Hello" }]);
await withRawProperties(note, { "as:content": [{ "@value": "Hello" }] });
await withRawProperties(note, [["content", null]]);
~~~~

The rule checks string literals, templates without expressions, `const`
bindings to those, and global `new URL("…")` calls without a base argument.
Dynamic values, `new URL(relative, base)`, and `URL` objects bound to
a variable are ignored, since a `URL` object can be changed after it is
constructed.  For `withRawProperties()`, it checks keys in inline object
literals and the first element of each inline array tuple.  Computed keys can
use the same static string expressions; own identifier and shorthand entry
keys are their literal property names.  Primitive literal keys are converted
to strings as JavaScript does.  TypeScript `as`, `satisfies`, non-null, and
type assertions are unwrapped around arguments, tuple entries, and key
expressions.  Methods and accessors with ambiguous identifier keys are
ignored because the providers cannot consistently distinguish their computed
forms.  Literal and template keys, and keys in those TypeScript wrappers,
remain checked.

Records and arrays stored in variables are ignored because their keys or
entries can change, including values typed with `as const`.  Maps and
generators are not inspected.  An object literal that visibly supplies the
global `Symbol.iterator` member is treated as an iterable, so its ordinary
fields are not checked as record keys.  Spreads and dynamic keys are skipped
while explicit neighboring keys are still checked.  ESLint suggestions replace
only literals at the call site; shared constants and identifier keys are
never rewritten.

Calls inside TypeScript namespace and enum bodies are ignored,
including calls in nested functions and enum initializers, and identifiers
declared by namespaces or enums are neither resolved as helpers nor followed
as constants, since declaration merging can make them refer to other values.

By default, only imports from `@fedify/vocab` are inspected, including
`jsr:`/`npm:` and versioned specifiers.  The deprecated
`@fedify/fedify/vocab` re-export is also inspected.  For other vocabulary
modules generated with `@fedify/vocab-tools`, add their exact import
specifiers to `modules`.
The option adds to the defaults.  List each custom specifier form you use,
such as both `@example/vocab` and `npm:@example/vocab`.

~~~~ typescript
// eslint.config.ts
import { plugin } from "@fedify/lint";

export default [{
  plugins: { "@fedify/lint": plugin },
  rules: {
    "@fedify/lint/raw-property-iri-invalid": ["warn", {
      modules: ["@example/vocab"],
    }],
  },
}];
~~~~

Oxlint 1.31.0 or later is required to pass rule options:

~~~~ jsonc
// .oxlintrc.json
{
  "jsPlugins": ["@fedify/lint/oxlint"],
  "rules": {
    "@fedify/lint/raw-property-iri-invalid": ["warn", {
      "modules": ["@example/vocab"]
    }]
  }
}
~~~~

Deno Lint plugin rules cannot receive options, so this rule inspects only
the default `@fedify/vocab` module specifiers there.  Like other Deno Lint
plugin rules, its reports are errors.  ESLint's recommended configuration
enables it as a warning; the strict configuration enables it as an error.

### `vocab-clone-verifier`

*This rule is available since Fedify 2.5.0.*

Warns when a `clone()` of a vocabulary object is dereferenced through
a `get*()` accessor, such as `getObject()` or `getContextHistory()`, without
a `verifyPortableObject` verifier.

::: info
This rule is available in ESLint and Oxlint, but not in Deno Lint: Deno turns on
every rule of a plugin as soon as the plugin is listed and reports every plugin
rule as an error, so a heuristic warning could block CI.  In ESLint, the
*recommended* configuration enables it as a warning and *strict* as an error.
In Oxlint, enable it by name.
:::

**Why it matters:**
An object can remember a verifier that its accessors use by default when they
dereference portable objects (see
[*Default verifiers*](./vocab.md#default-verifiers)). Objects that Fedify
parses for you, such as activities that inboxes receive, have one.  `clone()`
does not inherit it: the clone uses only the options passed to `clone()`, so an
accessor called on the clone may accept a portable object without verifying
it.  `deepClone()` keeps each object's default (see
[*Deep copies*](./vocab.md#deep-copies)).

~~~~ typescript
import type { Context } from "@fedify/fedify";
import type { Note } from "@fedify/vocab";

async function history(ctx: Context<void>, note: Note) {
  // ❌ Reported: the clone does not inherit note's default verifier.
  await note.clone().getContextHistory({ crossOrigin: "trust" });

  // ✅ Pass a verifier, for example the context, to clone():
  await note.clone({}, ctx).getContextHistory({ crossOrigin: "trust" });

  // ✅ Or keep the defaults with deepClone():
  await note.deepClone().getContextHistory({ crossOrigin: "trust" });

  // ✅ Or pass a verifier to the accessor:
  await note.clone().getContextHistory({
    crossOrigin: "trust",
    verifyPortableObject: ctx.verifyPortableObject,
  });

  // ✅ Not reported: the clone is only serialized.
  await note.clone({ content: "Edited" }).toJsonLd();
}
~~~~

The rule only reads the code; it cannot see whether an object actually has
a default verifier at runtime, so its message says that the clone *may* skip
verification.  It follows vocabulary objects that may have a default verifier:

 -  Parameters and variables annotated with a type imported from
    `@fedify/vocab` (also with `import type`, renamed imports such as
    `import { Object as APObject }`, namespace imports such as `vocab.Note`,
    and unions with `null` or `undefined`).
 -  Objects constructed with `new Note(values, options)`,
    `Note.fromJsonLd(json, options)`, or `lookupObject(id, options)` whose
    options are, or may be, a verifier, such as a `Context`.
 -  `this` and `super` in instance members of a class that extends
    a vocabulary class.
 -  Results of `get*()` accessors, `deepClone()`, and `clone()` with
    a verifier, on such objects, including through `const` aliases and
    `for await` loops.

It reports a `clone()` whose options pass no verifier when the copy is then
used to call a `get*()` accessor whose options pass no verifier either.
Options that are not an object literal, such as a `Context` or a variable, are
assumed to pass a verifier.  An explicit `verifyPortableObject: undefined` or
`null` is taken as a deliberate choice and not reported, and neither is an
accessor called with `dereference: false`.  Each `clone()` is reported once,
even if its copy is dereferenced several times.  If the copy is cloned again
without a verifier before it is dereferenced, the rule reports the first
`clone()` and says that every copy has to keep the verifier.

ESLint and Oxlint offer an editor suggestion that replaces `clone()` with
`deepClone()`, but never an automatic fix: `deepClone()` copies the whole
object graph, which can be much more expensive, drops cached JSON-LD and signed
representations, which can change serialization and signature validity, and is
only available since Fedify 2.5.0.  Passing a verifier to `clone()` is often the
cheaper fix.

The analysis is limited to what it can follow syntactically within a file:

 -  It does not follow values through function calls, return values, object
    properties such as `this.note`, or other modules, and does not use type
    information.  Variables that are reassigned are not followed.
 -  Activities that inbox listeners receive and results of
    `~Context.lookupObject()` are not followed unless they are annotated with
    a vocabulary type.
 -  Calling a plural accessor, such as `getAttachments()`, counts as
    dereferencing even if the returned iterable is never consumed.
 -  Custom `clone()` overrides and custom `get*()` methods of subclasses are
    treated like the generated ones.
 -  An accessor called on a copy is reported even if the property is already
    embedded or cached, so that nothing would be fetched.
 -  Conditional and logical expressions, such as `a ?? b`, are not followed.
 -  Type parameters and local types are not told apart from imported
    vocabulary types of the same name.

By default, only imports from `@fedify/vocab` are followed, including
`jsr:`/`npm:` and versioned specifiers, and the deprecated
`@fedify/fedify/vocab` re-export.  For other vocabulary modules generated with
`@fedify/vocab-tools`, add their exact import specifiers to `modules`, in the
same way as for [`raw-property-iri-invalid`](#raw-property-iri-invalid):

~~~~ jsonc
// .oxlintrc.json
{
  "jsPlugins": ["@fedify/lint/oxlint"],
  "rules": {
    "@fedify/lint/vocab-clone-verifier": ["warn", {
      "modules": ["@example/vocab"]
    }]
  }
}
~~~~

### `deno-kv-store-deprecated`

Warns when `DenoKvStore` from the deprecated *@fedify/denokv* package is
imported or used.

**When this rule applies:**
Code imports `DenoKvStore` from `@fedify/denokv` (including aliases,
`import type`, and named re-exports), or imports the package namespace
(`import * as denokv from "@fedify/denokv"`).  A namespace import is reported
as a whole because the rule does not resolve which member the code uses.
Dynamic `import()` calls and `export * from "@fedify/denokv"` are not
covered.

**Why it matters:**
Deno KV was built primarily for Deno Deploy, which is shutting down.
`@fedify/denokv` remains supported throughout Fedify 2.x, but it will be
removed in Fedify 3.0.0.  Use `SqliteKvStore` from *@fedify/sqlite* for local
or single-node deployments, `PostgresKvStore`, `RedisKvStore`, or
`MysqlKvStore` for production, or `WorkersD1KvStore` from *@fedify/cfworkers*
on Cloudflare Workers.

~~~~ typescript
// ❌ Bad: importing the deprecated adapter
import { DenoKvStore } from "@fedify/denokv";

// ✅ Good: using SQLite instead
import { SqliteKvStore } from "@fedify/sqlite";
~~~~

> [!NOTE]
> Deno Lint reports plugin rules as errors and has no warning level, so this
> rule fails `deno lint` rather than warning.  Exclude
> `fedify-lint/deno-kv-store-deprecated` through `lint.rules.exclude` while
> you migrate.  The ESLint `strict` configuration also enables it as an error.

See [#1336] for the removal plan.

[#1336]: https://github.com/fedify-dev/fedify/issues/1336

### `deno-kv-message-queue-deprecated`

Warns when `DenoKvMessageQueue` from the deprecated *@fedify/denokv* package
is imported or used.

**When this rule applies:**
Code imports `DenoKvMessageQueue` from `@fedify/denokv` (including aliases,
`import type`, and named re-exports), or imports the package namespace
(`import * as denokv from "@fedify/denokv"`).  A namespace import is reported
as a whole because the rule does not resolve which member the code uses.
Dynamic `import()` calls and `export * from "@fedify/denokv"` are not
covered.

**Why it matters:**
Deno KV was built primarily for Deno Deploy, which is shutting down.
`@fedify/denokv` remains supported throughout Fedify 2.x, but it will be
removed in Fedify 3.0.0.  Use `SqliteMessageQueue` from *@fedify/sqlite* for
local or single-node deployments, or `PostgresMessageQueue`,
`RedisMessageQueue`, `MysqlMessageQueue`, `AmqpMessageQueue`, or
`WorkersMessageQueue` for production.

~~~~ typescript
// ❌ Bad: importing the deprecated adapter
import { DenoKvMessageQueue } from "@fedify/denokv";

// ✅ Good: using SQLite instead
import { SqliteMessageQueue } from "@fedify/sqlite";
~~~~

> [!NOTE]
> Deno Lint reports plugin rules as errors and has no warning level, so this
> rule fails `deno lint` rather than warning.  Exclude
> `fedify-lint/deno-kv-message-queue-deprecated` through `lint.rules.exclude`
> while you migrate.  The ESLint `strict` configuration also enables it as an
> error.

See [#1336] for the removal plan.


Example
-------

Here's an example of code that would trigger lint errors:

~~~~ typescript twoslash
// @noErrors: 2345
import { createFederation } from "@fedify/fedify";
import { Person } from "@fedify/vocab";
const federation = createFederation<void>({ kv: null as any });
// ---cut-before---
// ❌ Wrong: Using relative URL for actor ID
federation.setActorDispatcher(
  "/{identifier}",
  (_ctx, identifier) => {
    return new Person({
      id: new URL(`/${identifier}`), // ❌ Should use ctx.getActorUri()
      name: "Example User",
    });
  },
);
~~~~

Corrected version:

~~~~ typescript twoslash
// @noErrors: 2345
import { createFederation } from "@fedify/fedify";
import { Person } from "@fedify/vocab";
const federation = createFederation<void>({ kv: null as any });
// ---cut-before---
// ✅ Correct: Using Context.getActorUri() for actor ID
federation.setActorDispatcher(
  "/{identifier}",
  (ctx, identifier) => {
    return new Person({
      id: ctx.getActorUri(identifier), // ✅ Correct
      name: "Example User",
      inbox: ctx.getInboxUri(identifier),
      outbox: ctx.getOutboxUri(identifier),
      followers: ctx.getFollowersUri(identifier),
      // ... other required properties
    });
  },
);
~~~~

When you run the linter on the incorrect code, you'll see an error like:

~~~~
error[fedify-lint/actor-id-mismatch]: Actor's `id` property must match
`ctx.getActorUri(identifier)`. Ensure you're using the correct context method.
~~~~


See also
--------

 -  [`@fedify/lint` on JSR]
 -  [`@fedify/lint` on npm]
 -  [ESLint documentation]
 -  [Oxlint documentation]
 -  [Deno Lint plugins documentation]
 -  [Example project]

[`@fedify/lint` on JSR]: https://jsr.io/@fedify/lint
[`@fedify/lint` on npm]: https://www.npmjs.com/package/@fedify/lint
[ESLint documentation]: https://eslint.org/
[Oxlint documentation]: https://oxc.rs/docs/guide/usage/linter/
[Deno Lint plugins documentation]: https://docs.deno.com/runtime/reference/lint_plugins/
[Example project]: https://github.com/fedify-dev/fedify/tree/main/examples/lint
