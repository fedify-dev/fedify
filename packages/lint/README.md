@fedify/lint: Lint plugins for Fedify
=====================================

[![npm][npm badge]][npm]
[![JSR][JSR badge]][JSR]
[![@fedify@hackers.pub][@fedify@hackers.pub badge]][@fedify@hackers.pub]

*This package is available since Fedify 2.0.0.*

This package provides [ESLint], [Oxlint], and [Deno Lint] plugins with lint
rules specifically designed for [Fedify] applications.  It helps you catch
common mistakes and enforce best practices when building federated server apps
with Fedify.

The plugin includes rules that check for:

 -  Proper actor ID configuration
 -  Required actor properties (inbox, outbox, followers, etc.)
 -  Correct URL patterns for actor collections
 -  Public key and assertion method requirements
 -  Collection filtering implementation
 -  Full property IRIs for raw-property helpers (`raw-property-iri-invalid`)
 -  Dereferencing through `clone()` copies that drop portable-object
    verification (`vocab-clone-verifier`)

[npm badge]: https://img.shields.io/npm/v/@fedify/lint?logo=npm
[npm]: https://www.npmjs.com/package/@fedify/lint
[JSR badge]: https://jsr.io/badges/@fedify/lint
[JSR]: https://jsr.io/@fedify/lint
[@fedify@hackers.pub badge]: https://fedi-badge.minhee.org/@fedify@hackers.pub/followers.svg
[@fedify@hackers.pub]: https://hackers.pub/@fedify
[ESLint]: https://eslint.org/
[Oxlint]: https://oxc.rs/docs/guide/usage/linter/
[Deno Lint]: https://docs.deno.com/runtime/reference/lint_plugins/
[Fedify]: https://fedify.dev/

### ESLint configuration example

~~~~ typescript
// eslint.config.ts

import fedifyLint from "@fedify/lint";

export default fedifyLint;
~~~~

### Oxlint configuration example

~~~~ jsonc
// .oxlintrc.json

{
  "jsPlugins": ["@fedify/lint/oxlint"],
  "rules": {
    "@fedify/lint/actor-id-required": "error",
    "@fedify/lint/actor-id-mismatch": "error",
    "@fedify/lint/actor-inbox-property-required": "warn"
  }
}
~~~~

### Deno Lint configuration example

~~~~ jsonc
// deno.json

{
  "lint": {
    "plugins": ["jsr:@fedify/lint"]
  }
}
~~~~


Features
--------

The `@fedify/lint` package provides comprehensive linting rules for Fedify
federation code:

### Actor validation rules

 -  **`actor-id-required`**: Ensures all actors have an `id` property
 -  **`actor-id-mismatch`**: Validates that actor IDs match the expected URI
    from `Context.getActorUri()`
 -  **`actor-preferred-username-required`**: Ensures actors expose a stable
    `preferredUsername`
 -  **`actor-profile-url-required`**: Ensures actors include a `url` (or
    `urls`) pointing to their human-readable profile page
 -  **`actor-public-key-required`**: Ensures actors have public keys for
    HTTP Signatures
 -  **`actor-assertion-method-required`**: Validates assertion methods for
    Object Integrity Proofs

### Collection property rules

 -  **`actor-inbox-property-required`**: Ensures inbox is defined when
    `setInboxListeners` is set
 -  **`actor-inbox-property-mismatch`**: Validates inbox URI from `getInboxUri`
 -  **`actor-outbox-property-required`**: Ensures outbox is defined when
    `setOutboxDispatcher` is set
 -  **`actor-outbox-property-mismatch`**: Validates outbox URI from
    `getOutboxUri`
 -  **`actor-followers-property-required`**: Ensures followers is defined when
    `setFollowersDispatcher` is set
 -  **`actor-followers-property-mismatch`**: Validates followers URI from
    `getFollowersUri`
 -  **`actor-following-property-required`**: Ensures following is defined when
    `setFollowingDispatcher` is set
 -  **`actor-following-property-mismatch`**: Validates following URI from
    `getFollowingUri`
 -  **`actor-liked-property-required`**: Ensures liked is defined when
    `setLikedDispatcher` is set
 -  **`actor-liked-property-mismatch`**: Validates liked URI from `getLikedUri`
 -  **`actor-featured-property-required`**: Ensures featured is defined when
    `setFeaturedDispatcher` is set
 -  **`actor-featured-property-mismatch`**: Validates featured URI from
    `getFeaturedUri`
 -  **`actor-featured-tags-property-required`**: Ensures featuredTags is defined
    when `setFeaturedTagsDispatcher` is set
 -  **`actor-featured-tags-property-mismatch`**: Validates featuredTags URI from
    `getFeaturedTagsUri`
 -  **`actor-shared-inbox-property-required`**: Ensures sharedInbox is defined
    when `setInboxListeners` is set
 -  **`actor-shared-inbox-property-mismatch`**: Validates sharedInbox URI from
    `getInboxUri`
 -  **`actor-upload-media-property-required`**: Ensures endpoints.uploadMedia is
    defined when `setMediaUploader` is set
 -  **`actor-upload-media-property-mismatch`**: Validates endpoints.uploadMedia
    URI from `getMediaUploaderUri`

The mismatch rules for actor `id`, `inbox`, `outbox`, `followers`, `following`,
`liked`, `featured`, and `featuredTags` also accept the corresponding
`getPortable*Uri()` method.  They accept an inline
`toCompatibleEf61Id(ctx.getPortable*Uri(identifier, did), gateway)` call for
gateway-compatible IDs.

### Other rules

 -  **`collection-filtering-not-implemented`**: Warns about missing collection
    filtering implementation (`setFollowersDispatcher` only for now)
 -  **`media-uploader-object-uri-required`**: Warns when a `setMediaUploader`
    callback does not derive its return value from `getObjectUri`
 -  **`media-uploader-authorization-required`**: Warns when `setMediaUploader`
    is registered without an `authorize` hook
 -  **`outbox-listener-delivery-not-awaited`**: Warns when an outbox or inbox
    listener, or a task handler, calls `sendActivity` or `forwardActivity` and
    does not wait for the result (ESLint and Oxlint only)
 -  **`raw-property-iri-invalid`**: Warns when a property IRI passed to
    `getRawPropertyValues()`, `getRawPropertyValue()`, or `withRawProperty()`,
    or a static record or tuple key passed to `withRawProperties()`, is not a
    full `http:` or `https:` IRI, e.g., a term or a compact IRI like
    `as:content`; the `modules` option, available in ESLint and Oxlint only,
    adds other generated vocabulary modules to `@fedify/vocab`
 -  **`vocab-clone-verifier`**: Warns when a `clone()` of a vocabulary object,
    which does not inherit the object's default `verifyPortableObject`, is
    dereferenced through a `get*()` accessor without a verifier; pass
    a verifier, such as a `Context`, to `clone()`, or use `deepClone()`
    (ESLint and Oxlint only)

### Deprecation rules

 -  **`deno-kv-store-deprecated`**: Warns when the deprecated `DenoKvStore`
    from *@fedify/denokv* is imported or used
 -  **`deno-kv-message-queue-deprecated`**: Warns when the deprecated
    `DenoKvMessageQueue` from *@fedify/denokv* is imported or used

`@fedify/denokv` is deprecated since Fedify 2.5.0 and will be removed in
Fedify 3.0.0.  The ESLint recommended configuration enables these rules as
warnings.  Oxlint has no preset, so enable them explicitly with `"warn"`.
Deno Lint has no warning level and reports every plugin rule as an error; see
the [linting manual] for how to exclude them with
`rules.exclude`.

[linting manual]: https://fedify.dev/manual/lint#turning-rules-off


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


Usage (ESLint)
--------------

### Basic setup

Add the plugin to your ESLint configuration file (e.g., *eslint.config.ts*
or *eslint.config.js*):

~~~~ typescript
import fedifyLint from "@fedify/lint";

// If your `createFederation` code is in `federation.ts` or `federation/**.ts`
export default fedifyLint; 

// Or specify your own federation files
export default {
  ...fedifyLint,
  files: ["my-own-federation.ts"],
};

// If you use other ESLint configurations

export default [
  otherConfig,
  fedifyLint,
];
~~~~

The default configuration applies recommended rules to files that match
common federation-related patterns (e.g., *federation.ts*, _federation/\*.ts_).

### Custom configuration

You can customize which files to lint and which rules to enable:

~~~~ typescript
import { plugin } from "@fedify/lint";

export default [{
  files: ["src/federation/**/*.ts"],  // Your federation code location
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

~~~~ typescript
import fedifyLint from "@fedify/lint";

export default fedifyLint;
~~~~

#### Strict

Enables all rules as errors:

~~~~ typescript
import { plugin } from "@fedify/lint";

export default [{
  files: ["**/*.ts"],
  ...plugin.configs.strict,
}];
~~~~


Usage (Oxlint)
--------------

[Oxlint] is a fast Rust-based linter that supports ESLint-compatible JS plugins.
The `@fedify/lint/oxlint` subpath export plugs the Fedify rules into Oxlint's
[JS plugin API].

> [!NOTE]
> Oxlint's JS plugin API is currently in alpha and not subject to semver.

[JS plugin API]: https://oxc.rs/docs/guide/usage/linter/writing-js-plugins.html

### Basic setup

Add the plugin and the rules you want to enable to your *.oxlintrc.json*:

~~~~ json
{
  "$schema": "https://raw.githubusercontent.com/oxc-project/oxc/main/npm/oxlint/configuration_schema.json",
  "jsPlugins": ["@fedify/lint/oxlint"],
  "rules": {
    "@fedify/lint/actor-id-required": "error",
    "@fedify/lint/actor-id-mismatch": "error",
    "@fedify/lint/deno-kv-store-deprecated": "warn",
    "@fedify/lint/deno-kv-message-queue-deprecated": "warn"
  }
}
~~~~

Rule IDs are namespaced under `@fedify/lint/`, matching the ESLint
configuration above.

### Custom configuration

Enable any subset of the rules listed in the *Features* section above. Each
rule can be set to `"error"`, `"warn"`, or `"off"`:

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

Add a script to *package.json*:

~~~~ jsonc
{
  "scripts": {
    "lint": "oxlint ."
  }
}
~~~~

Then run:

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


Usage (Deno Lint)
-----------------

### Basic setup

Add the plugin to your *deno.json* configuration file:

~~~~ json
{
  "lint": {
    "plugins": ["jsr:@fedify/lint"]
  }
}
~~~~

This enables every rule provided by the plugin. Deno reports plugin rules
as errors; it does not support a recommended subset or configurable severity
levels for plugin rules.

### Custom configuration

Disable individual plugin rules through `lint.rules.exclude`, using the
plugin name `fedify-lint` as the prefix:

~~~~ json
{
  "lint": {
    "plugins": ["jsr:@fedify/lint"],
    "rules": {
      "exclude": [
        "fedify-lint/actor-featured-property-required"
      ]
    }
  }
}
~~~~

`rules.tags` and `rules.include` apply to Deno's built-in rules, not plugin
rules. See the [linting manual] for more details.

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


Example
-------

Here's an example of code that would trigger lint errors:

~~~~ typescript
// ❌ Wrong: Using relative URL for actor ID
import { createFederation, Person } from "@fedify/fedify";

const federation = createFederation({ /* ... */ });

federation.setActorDispatcher(
  "/{identifier}",
  (_ctx, identifier) => {
    return new Person({
      id: new URL(`/${identifier}`),  // ❌ Should use ctx.getActorUri()
      name: "Example User",
    });
  },
);
~~~~

Corrected version:

~~~~ typescript
// ✅ Correct: Using Context.getActorUri() for actor ID
import { createFederation, Person } from "@fedify/fedify";

const federation = createFederation({ /* ... */ });

federation.setActorDispatcher(
  "/{identifier}",
  (ctx, identifier) => {
    return new Person({
      id: ctx.getActorUri(identifier),  // ✅ Correct
      name: "Example User",
      inbox: ctx.getInboxUri(identifier),
      outbox: ctx.getOutboxUri(identifier),
      followers: ctx.getFollowersUri(identifier),
      // ... other required properties
    });
  },
);
~~~~


Running the linter
------------------

### ESLint

Set up your ESLint configuration as shown above and add a follwing script on
`package.json`:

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

or run the linter directly via command line:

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

### Deno Lint

Run Deno's linter with the plugin enabled:

~~~~ sh
deno lint
~~~~

You can also specify which files or directories to lint:

~~~~ sh
deno lint federation.ts
deno lint src/federation/
~~~~


See also
--------

 -  [Fedify Documentation]
 -  [ESLint Documentation]
 -  [Example Project]

[Fedify Documentation]: https://fedify.dev/
[ESLint Documentation]: https://eslint.org/
[Example Project]: https://github.com/fedify-dev/fedify/tree/main/examples/lint
