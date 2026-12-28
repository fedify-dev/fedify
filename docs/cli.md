---
description: >-
  The fedify command is a CLI toolchain for Fedify and debugging
  ActivityPub-enabled federated server apps.  This section explains the key
  features of the fedify command.
---

`fedify`: CLI toolchain
=======================

The `fedify` command is a CLI toolchain for Fedify and debugging
ActivityPub-enabled federated server apps.  Although it is primarily designed
for developers who use Fedify, it can be used with any ActivityPub-enabled
server.


Installation
------------

### Using npm

If you have [Node.js] or [Bun] installed, you can install `fedify` by running
the following command:

::: code-group

~~~~ sh [npm]
npm install -g @fedify/cli
~~~~

~~~~ sh [Bun]
bun install -g @fedify/cli
~~~~

:::

[Node.js]: https://nodejs.org/
[Bun]: https://bun.sh/

### Using Homebrew on macOS and Linux

If you are using macOS or Linux and have [Homebrew] installed, you can install
`fedify` by running the following command:

~~~~ sh
brew install fedify
~~~~

[Homebrew]: https://brew.sh/

### Using Scoop on Windows

If you are using Windows and have [Scoop] installed, you can install `fedify`
by running the following command:

~~~~ powershell
scoop install fedify
~~~~

[Scoop]: https://scoop.sh/

### Using Deno

If you have [Deno] installed, you can install `fedify` by running the following
command:

::: code-group

~~~~ sh [Linux]
deno install \
  -gA \
  --unstable-fs --unstable-kv \
  -n fedify \
  jsr:@fedify/cli
~~~~

~~~~ sh [macOS]
deno install \
  -gA \
  --unstable-fs --unstable-kv \
  -n fedify \
  jsr:@fedify/cli
~~~~

~~~~ powershell [Windows]
deno install `
  -gA `
  --unstable-fs --unstable-kv `
  -n fedify `
  jsr:@fedify/cli
~~~~

:::

On Deno versions earlier than 2.7.0, add `--unstable-temporal` to the install
command above.

[Deno]: https://deno.com/

### Using mise

If you have [mise] installed, you can install `fedify` by running the following
command:

~~~~ sh
mise use -g github:fedify-dev/fedify
~~~~

[mise]: https://mise.jdx.dev/

### Downloading the executable

You can download the pre-built executables from the [releases] page.  Download
the appropriate executable for your platform and put it in your `PATH`.

[releases]: https://github.com/fedify-dev/fedify/releases


Configuration file
------------------

*This feature is available since Fedify 2.0.0.*

The `fedify` command supports configuration files to set default values for
command options.  Configuration files are written in [TOML] format.

[TOML]: https://toml.io/

### Configuration file locations

Configuration files are loaded from the following locations in order, with
later files taking precedence over earlier ones:

1.  System-wide configuration directories (see below)
2.  *~/.config/fedify/config.toml* (user-level, or
    `$XDG_CONFIG_HOME/fedify/config.toml`)
3.  *.fedify.toml* in the current working directory (project-level)
4.  Custom path specified via `--config` option (highest precedence)

The system-wide and user-level config paths vary by operating system:

 -  **Linux/macOS (system)**: Directories listed in `$XDG_CONFIG_DIRS`
    (default: */etc/xdg/fedify/config.toml*)
 -  **Linux/macOS (user)**: `$XDG_CONFIG_HOME/fedify/config.toml`
    (default: *~/.config/fedify/config.toml*)
 -  **Windows (system)**: *%ProgramData%\\fedify\\config.toml*
 -  **Windows (user)**: *%APPDATA%\\fedify\\config.toml*

### `--config`: Load an additional configuration file

You can specify an additional configuration file to load using the `--config`
option:

~~~~ sh
fedify --config ./my-config.toml lookup @user@example.com
~~~~

This file is loaded after all standard configuration files and takes the
highest precedence.

### `--ignore-config`: Ignore all configuration files

The `--ignore-config` option skips loading all configuration files.  This is
useful for CI environments or when you want reproducible behavior:

~~~~ sh
fedify --ignore-config lookup @user@example.com
~~~~

### Configuration file structure

Below is an example configuration file showing all available options:

~~~~ toml
# Global settings (apply to all commands)
debug = false
userAgent = "MyApp/1.0"
tunnelService = "fedify.com.es"  # Or "serveo.net" or "pinggy.io"

[webfinger]
allowPrivateAddress = false
maxRedirection = 5

[lookup]
authorizedFetch = false
firstKnock = "draft-cavage-http-signatures-12"  # or "rfc9421"
allowPrivateAddress = false
traverse = false
suppressErrors = false
reverse = false
defaultFormat = "default"  # "default", "raw", "compact", or "expand"
separator = "----"  # ignored with --jq and --jq-raw
timeout = 30  # seconds

[inbox]
actorName = "Fedify Ephemeral Actor"
actorSummary = "An ephemeral actor for testing purposes."
authorizedFetch = false
noTunnel = false
follow = ["@user@example.com"]
acceptFollow = ["*"]

[relay]
protocol = "mastodon"  # or "litepub"
port = 8000
name = "Fedify Relay"
persistent = "/path/to/relay.db"  # optional, uses in-memory if not specified
noTunnel = false
acceptFollow = ["*"]
rejectFollow = []

[nodeinfo]
raw = false
bestEffort = false
showFavicon = true
showMetadata = false
timeout = 10  # seconds
~~~~

All configuration options are optional.  Command-line arguments always take
precedence over configuration file values.


`fedify init`: Initializing a Fedify project
--------------------------------------------

*This command is available since Fedify 0.12.0.*

[![The “fedify init” command demo](https://asciinema.org/a/979416.svg)](https://asciinema.org/a/979416)

The `fedify init` command is used to initialize a new Fedify project.
It creates a new directory with the necessary files and directories for a
Fedify project.  To create a new Fedify project, run the below command:

~~~~ sh
fedify init my-fedify-project
~~~~

The above command will start the interactive prompt to initialize a new Fedify
project.  It will ask you a few questions to set up the project:

 -  Web framework: Bare-bones, [Hono], [Elysia], [Express], [Nitro], [Next.js],
    or [Astro]
 -  Package manager: [npm], [pnpm], [Yarn], [Bun], or [Deno]
 -  Message queue: In-Process, [Redis], [PostgreSQL], [AMQP] (e.g., [RabbitMQ]),
    or [Deno KV] (deprecated; if Deno)
 -  Key–value store: In-Memory, [Redis], [PostgreSQL], or [Deno KV]
    (deprecated; if Deno)

> [!TIP]
> Projects created with `fedify init` automatically include [`@fedify/lint`]
> for consistent code linting.  Node.js and Bun projects get an *.oxlintrc.json*
> with `@fedify/lint/oxlint`, while Deno projects get a lint plugin configured
> in *deno.json*.

> [!NOTE]
> If you find the full `@fedify/cli` toolchain too heavy for your needs, you
> can use [`@fedify/create`] instead to scaffold a new Fedify project without
> installing the CLI globally.  See the
> [*Alternative: Using `@fedify/create`*](./install.md#alternative-using-fedify-create)
> section for details.

Alternatively, you can specify the options in the command line to skip some of
interactive prompts:

[Hono]: https://hono.dev/
[Elysia]: https://elysiajs.com/
[Express]: https://expressjs.com/
[Nitro]: https://nitro.unjs.io/
[Next.js]: https://nextjs.org/
[Astro]: https://astro.build/
[npm]: https://www.npmjs.com/
[pnpm]: https://pnpm.io/
[Yarn]: https://yarnpkg.com/
[Redis]: https://redis.io/
[PostgreSQL]: https://www.postgresql.org/
[AMQP]: https://www.amqp.org/
[RabbitMQ]: https://www.rabbitmq.com/
[Deno KV]: https://deno.com/kv
[`@fedify/lint`]: /manual/lint
[`@fedify/create`]: https://www.npmjs.com/package/@fedify/create

### `-p`/`--package-manager`: Package manager

You can specify the package manager by using the `-p`/`--package-manager`
option.  The available options are:

 -  `npm`: [npm]
 -  `pnpm`: [pnpm]
 -  `yarn`: [Yarn]
 -  `bun`: [Bun]
 -  `deno`: [Deno]

### `-w`/`--web-framework`: Web framework

You can specify the web framework to integrate with Fedify by using
the `-w`/`--web-framework` option.  The available options are:

 -  `bare-bones`: A minimal setup without any web framework integration, but in
    Node.js, [Hono] is used for a simple adapter for a lightweight experience.
 -  `hono`: [Hono]
 -  `nitro`: [Nitro]
 -  `next`: [Next.js]
 -  `elysia`: [Elysia]
 -  `astro`: [Astro]
 -  `express`: [Express]

### `-k`/`--kv-store`: key–value store

You can specify the key–value store to use by using the `-k`/`--kv-store`
option.  The available options are:

 -  `in-memory`: An in-memory key–value store that does not persist data across
    restarts.  This is useful for testing and development purposes.
 -  `redis`: [Redis]
 -  `postgres`: [PostgreSQL]
 -  `denokv`: [Deno KV] (deprecated; if Deno)

### `-m`/`--message-queue`: Message queue

You can specify the message queue to use by using the `-m`/`--message-queue`
option.  The available options are:

 -  `in-process`: An in-process message queue that does not persist messages
    across restarts.  This is useful for testing and development purposes.
 -  `redis`: [Redis]
 -  `postgres`: [PostgreSQL]
 -  `amqp`: [AMQP] (e.g., [RabbitMQ])
 -  `denokv`: [Deno KV] (deprecated; if Deno)

> [!WARNING]
> `denokv` is deprecated since Fedify 2.5.0 and will be removed in Fedify
> 3.0.0.  The initializer still generates a working project when it is
> selected, but new projects should use SQLite for local or single-node
> deployments.  See [#1336] for the removal plan.

[#1336]: https://github.com/fedify-dev/fedify/issues/1336

### `--dry-run`: Preview without creating files

*This option is available since Fedify 1.8.0.*

The `--dry-run` option allows you to preview what files and configurations would
be created without actually creating them.  This is useful for reviewing the
project structure before committing to the initialization.

~~~~ sh
fedify init my-fedify-project --dry-run
~~~~

When using `--dry-run`, the command will:

 -  Display all files that would be created with their contents
 -  Show which dependencies would be installed
 -  Preview any commands that would be executed
 -  Not create any directories or files on your filesystem

This option works with all other initialization options, allowing you to preview
different configurations before making a decision.

### `--allow-non-empty`: Initialize in a non-empty directory

*This option is available since Fedify 2.2.0.*

By default, `fedify init` asks for confirmation before using a directory that
already contains files.  This prompt protects you from accidentally
initializing a project in the wrong directory.  In non-interactive scripts or
CI jobs, use the `--allow-non-empty` option to allow a non-empty target
directory:

~~~~ sh
fedify init . --allow-non-empty
~~~~

This option does not overwrite existing project files.  Before making changes,
`fedify init` checks the files it would generate and fails if any of them
already exist.  Unrelated files can remain in the target directory only when
the selected framework scaffolder accepts them.  Some scaffolders, such as
*create-next-app*, still reject unrelated files even if `fedify init` skips its
own confirmation prompt, while a freshly initialized *.git* directory remains
acceptable.

### `--skip-install`: Skip installing dependencies

*This option is available since Fedify 2.3.0.*

By default, `fedify init` runs the selected package manager's install command
right after scaffolding the project.  The `--skip-install` option scaffolds the
files without running install, which is useful when:

 -  installation is handled separately in a CI pipeline;
 -  the new project lives inside a monorepo whose dependencies are installed
    from the workspace root; or
 -  you want to inspect the generated files before installing.

~~~~ sh
fedify init my-fedify-project --skip-install
~~~~

After scaffolding, `fedify init` prints the command to run to install
dependencies later.  Other steps such as creating files, applying patches, and
running the framework-specific scaffolder (e.g., *create-next-app*) still
happen as usual; only the final install step is skipped.


`fedify fep`: Reading FEPs {#fedify-fep-reading-fediverse-enhancement-proposals}
--------------------------------------------------------------------------------

Read and search the [Fediverse Enhancement Proposals]
(FEPs) from a local snapshot:

~~~~ sh
fedify fep show 22cd
fedify fep show 22cd --word-wrap=80
fedify fep FEP-22CD
fedify fep w3id.org/fep/22cd
fedify fep list --status final
fedify fep search "attributing translations"
fedify fep cited-by 171b
fedify fep context 22cd | jq '."@context"'
~~~~

`show`, `context`, and `cited-by` accept a four-digit hexadecimal ID,
with an optional `FEP-` prefix, or a recognized FEP document URL. IDs are
case-insensitive. The URL may point to `w3id.org`, the Codeberg FEP
repository, or the FEP website. A section or commit link identifies the same
FEP in the active snapshot of the `main` branch. Run `fedify fep` for usage.

| Command                 | Output                                                                                     |
| ----------------------- | ------------------------------------------------------------------------------------------ |
| `show <fep>` or `<fep>` | The FEP's Markdown.                                                                        |
| `list`                  | The FEP catalog, ordered by ID.                                                            |
| `search <query>`        | FEPs whose title or body contains all query terms, with exact IDs and title matches first. |
| `cited-by <fep>`        | FEPs that link to the document.                                                            |
| `context <fep>`         | The FEP's attached JSON-LD document.                                                       |
| `refresh`               | Updates the local snapshot.                                                                |

`list`, `search`, and `cited-by` accept `--status draft`, `--status final`,
or `--status withdrawn`. The filter for `cited-by` applies to the FEPs
that cite the requested document. When these commands write to a pipe or
file, each result is one tab-separated line with four fields in this order:
ID, status, title, and canonical `https://w3id.org/fep/<id>` URL. An empty
result set produces no output and exits successfully.

When stdout is a terminal, `show` renders Markdown with underlined
level-one and level-two headings and two blank lines between sections.
It shows frontmatter such as status, authors, dates, and discussion links
under the title or at the top if there is no opening title.
Unordered lists use `•`, and ordered list text aligns across digit counts.
Nested lists are indented beyond the parent item's text.
It wraps prose at the terminal width
or at 80 columns when the width is unavailable.  Use `--word-wrap=80` to
set a width or `--no-word-wrap` to turn wrapping off.  Choose at most one
of `--raw`, `--word-wrap`, and `--no-word-wrap`.

On terminals that support OSC 8, web links use clickable labels and
relative links to other FEPs open their canonical URLs.  Use `--expand-links`
to show the destination in parentheses after the label.  Both are clickable.
Terminals without OSC 8 and those using `NO_COLOR` already show destinations
as text.  Set `FORCE_HYPERLINK` to `1` or `0` to override hyperlink detection.
Set `NO_COLOR` to a non-empty value to disable color and terminal control
sequences while retaining formatting.

On a terminal, `context` formats and highlights JSON.  Redirect either
`show` or `context` to receive the file's original bytes from the local
snapshot.  `show --raw` does the same even on a terminal, including when
`--expand-links` is present.  A FEP with no
attached JSON-LD context exits with status 1.  Use `context --allow-missing`
to make that case succeed with no output.  An unknown FEP or a malformed
context still reports an error.

[Fediverse Enhancement Proposals]: https://w3id.org/fep/

### Caching and offline use

The first read fills the cache. Later reads use the local snapshot until
you explicitly refresh it. The cache lives under
`$XDG_CACHE_HOME/fedify/fep/` (defaulting to *~/.cache/fedify/fep/*) on
Linux and macOS and under `%LOCALAPPDATA%\fedify\fep` on Windows.

Fedify uses Git to fetch the repository and downloads the official ZIP
when the Git executable is unavailable. ZIP extraction happens inside the
CLI. If the Git executable starts but cannot clone the repository, the
command reports its error. Git's system and user configuration files are
isolated for this fetch. If needed, supply a standard HTTPS proxy and use
the system trust store for its certificate.

~~~~ sh
fedify fep refresh
fedify fep search "translations" --refresh
fedify fep show 22cd --offline --raw
~~~~

Use `--refresh` on a read command to require a successful refresh first.
Use `--offline` on a read command to require an existing snapshot without
using the network. The two flags are mutually exclusive. A failed refresh
leaves the previous snapshot available for subsequent reads.


`fedify lookup`: Looking up an ActivityPub object
-------------------------------------------------

The `fedify lookup` command is used to look up an ActivityPub object by its URL
or an actor by its handle.

For example, the below command looks up a `Note` object with the given URL:

~~~~ sh
fedify lookup https://todon.eu/@hongminhee/112341925069749583
~~~~

The output will be like the below:

~~~~
Note {
  id: URL "https://todon.eu/users/hongminhee/statuses/112341925069749583",
  attachments: [
    Document {
      name: "The demo video on my terminal",
      url: URL "https://todon.eu/system/media_attachments/files/112/341/916/300/016/369/original/f83659866f94054f.mp"... 1 more character,
      mediaType: "video/mp4"
    }
  ],
  attribution: URL "https://todon.eu/users/hongminhee",
  contents: [
    '<p>I&#39;m working on adding a CLI toolchain to <a href="https://todon.eu/tags/Fedify" class="mentio'... 379 more characters,
    <en> '<p>I&#39;m working on adding a CLI toolchain to <a href="https://todon.eu/tags/Fedify" class="mentio'... 379 more characters
  ],
  published: 2024-04-27T07:08:57Z,
  replies: Collection {
    id: URL "https://todon.eu/users/hongminhee/statuses/112341925069749583/replies",
    first: CollectionPage {
      items: [
        URL "https://todon.eu/users/hongminhee/statuses/112343493232608516"
      ],
      partOf: URL "https://todon.eu/users/hongminhee/statuses/112341925069749583/replies",
      next: URL "https://todon.eu/users/hongminhee/statuses/112341925069749583/replies?min_id=112343493232608516&page"... 5 more characters
    }
  },
  url: URL "https://todon.eu/@hongminhee/112341925069749583",
  to: URL "https://www.w3.org/ns/activitystreams#Public",
  cc: URL "https://todon.eu/users/hongminhee/followers",
  sensitive: false
}
~~~~

### Looking up an actor by handle

You can also look up an actor by its handle or URL.  For example, the below
command looks up an actor with the given handle:

~~~~ sh
fedify lookup @fedify-example@fedify-blog.deno.dev
~~~~

The output will be like the below:

~~~~
Person {
  id: URL "https://fedify-blog.deno.dev/users/fedify-example",
  name: "Fedify Example Blog",
  published: 2024-03-03T13:18:11.857384756Z,
  summary: "This blog is powered by Fedify, a fediverse server framework.",
  url: URL "https://fedify-blog.deno.dev/",
  preferredUsername: "fedify-example",
  publicKey: CryptographicKey {
    id: URL "https://fedify-blog.deno.dev/users/fedify-example#main-key",
    owner: URL "https://fedify-blog.deno.dev/users/fedify-example",
    publicKey: CryptoKey {
      type: "public",
      extractable: true,
      algorithm: {
        name: "RSASSA-PKCS1-v1_5",
        modulusLength: 4096,
        publicExponent: Uint8Array(3) [ 1, 0, 1 ],
        hash: { name: "SHA-256" }
      },
      usages: [ "verify" ]
    }
  },
  inbox: URL "https://fedify-blog.deno.dev/users/fedify-example/inbox",
  outbox: URL "https://fedify-blog.deno.dev/users/fedify-example/outbox",
  following: URL "https://fedify-blog.deno.dev/users/fedify-example/following",
  followers: URL "https://fedify-blog.deno.dev/users/fedify-example/followers",
  endpoints: Endpoints { sharedInbox: URL "https://fedify-blog.deno.dev/inbox" },
  discoverable: true,
  suspended: false,
  memorial: false,
  indexable: true
}
~~~~

You can omit the `@` prefix when looking up an actor by handle:

~~~~ sh
fedify lookup fedify-example@fedify-blog.deno.dev
~~~~

Or you can look up an actor by `acct:` URL:

~~~~ sh
fedify lookup acct:fedify-example@fedify-blog.deno.dev
~~~~

### Looking up multiple objects at once

You can also look up multiple objects at once by specifying multiple URLs or
handles.  For example, the below command looks up multiple objects:

~~~~ sh
fedify lookup @hongminhee@fosstodon.org @fedify@hollo.social
~~~~

The output will be like the below:

~~~~
Person {
  ...
}
----
Person {
  ...
}
~~~~

As you can see, the outputs are separated by `----` by default.  You can change
the separator by using the [`-s`/`--separator`](#s-separator-output-separator)
option.

### Looking up portable objects

*This feature is available since Fedify 2.4.0.*

The `fedify lookup` command also looks up [FEP-ef61] portable objects, whose
IDs are `ap:` or `ap+ef61:` URIs with a [DID] instead of a host.  A portable
object is not served from its ID but from *gateways*, so the command needs to
know where to fetch it from:

 -  A portable ID with `@gateway` location hints is fetched through the
    gateways in the hints:

    ~~~~ sh
    fedify lookup 'ap://did:key:z6Mk.../actor?@gateway=https%3A%2F%2Fexample.com'
    ~~~~

 -  A bare portable ID needs the
    [`--gateway`](#gateway-gateways-of-portable-objects) option:

    ~~~~ sh
    fedify lookup --gateway https://example.com 'ap://did:key:z6Mk.../actor'
    ~~~~

 -  A compatible identifier, i.e., a gateway URL of a portable object, is
    fetched through the gateway it names:

    ~~~~ sh
    fedify lookup 'https://example.com/.well-known/apgateway/did:key:z6Mk.../actor'
    ~~~~

 -  The handle of a portable actor is looked up through WebFinger as usual.

In any case, a portable object is accepted only if it has a valid [Object
Integrity Proof](./manual/send.md#object-integrity-proofs) made by the DID in
its ID, since it belongs to its DID rather than to the server that serves it.
A portable collection without a proof is accepted only if it is served by
a gateway that its owner lists.  If no gateway returns an acceptable object,
the command tells why, e.g.:

~~~~
✖ Failed to fetch ap://did:key:z6Mk.../note
Rejected the portable object ap+ef61://did:key:z6Mk.../note, as its integrity proof is invalid.
~~~~

Portable IDs are printed in their canonical form, e.g.,
`ap+ef61://did:key:z6Mk.../actor`, without percent-encoding the DID.  See also
the [*Portable objects* section](./manual/context.md#portable-objects) of the
manual.

[FEP-ef61]: https://w3id.org/fep/ef61
[DID]: https://www.w3.org/TR/did-core/

### `-t`/`--traverse`: Traverse the collection

*This option is available since Fedify 0.14.0.*

The `-t`/`--traverse` option is used to traverse the collection when looking up
a collection object.  For example, the below command looks up a collection
object:

~~~~ sh
fedify lookup --traverse https://fosstodon.org/users/hongminhee/outbox
~~~~

The difference between with and without the `-t`/`--traverse` option is that
the former will output the objects in the collection, while the latter will
output the collection object itself.

When this option is enabled, each argument has to resolve to a collection.

### `--recurse`: Recurse through object relationships

*This option is available since Fedify 2.1.0.*

The `--recurse` option is used to recursively follow an object relationship.
This is useful when you want to walk a reply chain through `replyTarget`, or
follow quote relationships through `quote` or `quoteUrl`.

~~~~ sh
fedify lookup --recurse=replyTarget https://hollo.social/@fedify/019c8522-b247-79d3-b0e7-c6a2293bb1cf
~~~~

You can also provide the fully qualified property IRI:

~~~~ sh
fedify lookup --recurse=https://www.w3.org/ns/activitystreams#inReplyTo https://hollo.social/@fedify/019c8522-b247-79d3-b0e7-c6a2293bb1cf
~~~~

For quote relationships, both the short form and the full IRI are accepted:

~~~~ sh
fedify lookup --recurse=quote https://hollo.social/@fedify/019c8522-b247-79d3-b0e7-c6a2293bb1cf
fedify lookup --recurse=https://w3id.org/fep/044f#quote https://hollo.social/@fedify/019c8522-b247-79d3-b0e7-c6a2293bb1cf
fedify lookup --recurse=quoteUrl https://hollo.social/@fedify/019c8522-b247-79d3-b0e7-c6a2293bb1cf
fedify lookup --recurse=https://www.w3.org/ns/activitystreams#quoteUrl https://hollo.social/@fedify/019c8522-b247-79d3-b0e7-c6a2293bb1cf
~~~~

For short names, only Fedify property naming is accepted.  For example,
`replyTarget`, `quote`, and `quoteUrl` are accepted, while `inReplyTo`,
`_misskey_quote`, and `quoteUri` are not accepted as short forms.

> [!NOTE]
> `--recurse` and [`-t`/`--traverse`](#t-traverse-traverse-the-collection)
> are mutually exclusive.
>
> Recursive fetches disallow private/localhost addresses by default for
> safety.  URLs explicitly provided on the command line always allow private
> addresses, while recursive object fetches honor
> [`-p`/`--allow-private-address`](#p-allow-private-address-allow-private-ip-addresses)
> when you explicitly opt in.  Recursive JSON-LD `@context` URLs still remain
> blocked.

### `--recurse-depth`: Set recursion depth limit

*This option is available since Fedify 2.1.0.*

The `--recurse-depth` option sets the maximum recursion depth when using
[`--recurse`](#recurse-recurse-through-object-relationships).  By default, it
is set to `20`.

~~~~ sh
fedify lookup --recurse=replyTarget --recurse-depth=10 https://hollo.social/@fedify/019c8522-b247-79d3-b0e7-c6a2293bb1cf
~~~~

This option depends on the `--recurse` option.

### `-S`/`--suppress-errors`: Suppress partial errors during traversal or recursion

*This option is available since Fedify 0.14.0.*

The `-S`/`--suppress-errors` option is used to suppress partial errors during
traversal or recursion.

For traversal mode:

~~~~ sh
fedify lookup --traverse --suppress-errors https://fosstodon.org/users/hongminhee/outbox
~~~~

For recursion mode:

~~~~ sh
fedify lookup --recurse=replyTarget --suppress-errors https://hollo.social/@fedify/019c8522-b247-79d3-b0e7-c6a2293bb1cf
~~~~

The difference between with and without the `-S`/`--suppress-errors` option is
that the former will suppress the partial errors during traversal or recursion,
while the latter will stop on the first such error.

During collection traversal, a document loader timeout is still reported
with exit status 1.  Items already printed remain on standard output.
Errors from a [jq filter](#jq-filter-with-jq) are not suppressed either.

### `-c`/`--compact`: Compact JSON-LD

> [!NOTE]
> This option is mutually exclusive with `-e`/`--expanded` and `-r`/`--raw`.

You can also output the object in the [compacted JSON-LD] format by using the
`-c`/`--compact` option:

~~~~ sh
fedify lookup --compact https://todon.eu/@hongminhee/112341925069749583
~~~~

The output will be like the below:

~~~~ json
{
  "@context": "https://www.w3.org/ns/activitystreams",
  "id": "https://todon.eu/users/hongminhee/statuses/112341925069749583",
  "type": "Note",
  "attachment": {
    "type": "Document",
    "mediaType": "video/mp4",
    "name": "The demo video on my terminal",
    "url": "https://todon.eu/system/media_attachments/files/112/341/916/300/016/369/original/f83659866f94054f.mp4"
  },
  "attributedTo": "https://todon.eu/users/hongminhee",
  "cc": "https://todon.eu/users/hongminhee/followers",
  "content": "<p>I&#39;m working on adding a CLI toolchain to <a href=\"https://todon.eu/tags/Fedify\" class=\"mention hashtag\" rel=\"tag\">#<span>Fedify</span></a> to help with debugging.  The first feature I implemented is the ActivityPub object lookup.</p><p>Here&#39;s a demo.</p><p><a href=\"https://todon.eu/tags/fedidev\" class=\"mention hashtag\" rel=\"tag\">#<span>fedidev</span></a> <a href=\"https://todon.eu/tags/ActivityPub\" class=\"mention hashtag\" rel=\"tag\">#<span>ActivityPub</span></a></p>",
  "contentMap": {
    "en": "<p>I&#39;m working on adding a CLI toolchain to <a href=\"https://todon.eu/tags/Fedify\" class=\"mention hashtag\" rel=\"tag\">#<span>Fedify</span></a> to help with debugging.  The first feature I implemented is the ActivityPub object lookup.</p><p>Here&#39;s a demo.</p><p><a href=\"https://todon.eu/tags/fedidev\" class=\"mention hashtag\" rel=\"tag\">#<span>fedidev</span></a> <a href=\"https://todon.eu/tags/ActivityPub\" class=\"mention hashtag\" rel=\"tag\">#<span>ActivityPub</span></a></p>"
  },
  "published": "2024-04-27T07:08:57Z",
  "replies": {
    "id": "https://todon.eu/users/hongminhee/statuses/112341925069749583/replies",
    "type": "Collection",
    "first": {
      "type": "CollectionPage",
      "items": "https://todon.eu/users/hongminhee/statuses/112343493232608516",
      "next": "https://todon.eu/users/hongminhee/statuses/112341925069749583/replies?min_id=112343493232608516&page=true",
      "partOf": "https://todon.eu/users/hongminhee/statuses/112341925069749583/replies"
    }
  },
  "as:sensitive": false,
  "to": "as:Public",
  "url": "https://todon.eu/@hongminhee/112341925069749583"
}
~~~~

[compacted JSON-LD]: https://www.w3.org/TR/json-ld/#compacted-document-form

### `-e`/`--expanded`: Expanded JSON-LD

> [!NOTE]
> This option is mutually exclusive with `-c`/`--compact` and `-r`/`--raw`.

You can also output the object in the [expanded JSON-LD] format by using the
`-e`/`--expanded` option:

~~~~ sh
fedify lookup --expand https://todon.eu/@hongminhee/112341925069749583
~~~~

The output will be like the below:

~~~~ json
[
  {
    "@id": "https://todon.eu/users/hongminhee/statuses/112341925069749583",
    "@type": [
      "https://www.w3.org/ns/activitystreams#Note"
    ],
    "https://www.w3.org/ns/activitystreams#attachment": [
      {
        "@type": [
          "https://www.w3.org/ns/activitystreams#Document"
        ],
        "https://www.w3.org/ns/activitystreams#mediaType": [
          {
            "@value": "video/mp4"
          }
        ],
        "https://www.w3.org/ns/activitystreams#name": [
          {
            "@value": "The demo video on my terminal"
          }
        ],
        "https://www.w3.org/ns/activitystreams#url": [
          {
            "@id": "https://todon.eu/system/media_attachments/files/112/341/916/300/016/369/original/f83659866f94054f.mp4"
          }
        ]
      }
    ],
    "https://www.w3.org/ns/activitystreams#attributedTo": [
      {
        "@id": "https://todon.eu/users/hongminhee"
      }
    ],
    "https://www.w3.org/ns/activitystreams#cc": [
      {
        "@id": "https://todon.eu/users/hongminhee/followers"
      }
    ],
    "https://www.w3.org/ns/activitystreams#content": [
      {
        "@value": "<p>I&#39;m working on adding a CLI toolchain to <a href=\"https://todon.eu/tags/Fedify\" class=\"mention hashtag\" rel=\"tag\">#<span>Fedify</span></a> to help with debugging.  The first feature I implemented is the ActivityPub object lookup.</p><p>Here&#39;s a demo.</p><p><a href=\"https://todon.eu/tags/fedidev\" class=\"mention hashtag\" rel=\"tag\">#<span>fedidev</span></a> <a href=\"https://todon.eu/tags/ActivityPub\" class=\"mention hashtag\" rel=\"tag\">#<span>ActivityPub</span></a></p>"
      },
      {
        "@language": "en",
        "@value": "<p>I&#39;m working on adding a CLI toolchain to <a href=\"https://todon.eu/tags/Fedify\" class=\"mention hashtag\" rel=\"tag\">#<span>Fedify</span></a> to help with debugging.  The first feature I implemented is the ActivityPub object lookup.</p><p>Here&#39;s a demo.</p><p><a href=\"https://todon.eu/tags/fedidev\" class=\"mention hashtag\" rel=\"tag\">#<span>fedidev</span></a> <a href=\"https://todon.eu/tags/ActivityPub\" class=\"mention hashtag\" rel=\"tag\">#<span>ActivityPub</span></a></p>"
      }
    ],
    "https://www.w3.org/ns/activitystreams#published": [
      {
        "@type": "http://www.w3.org/2001/XMLSchema#dateTime",
        "@value": "2024-04-27T07:08:57Z"
      }
    ],
    "https://www.w3.org/ns/activitystreams#replies": [
      {
        "@id": "https://todon.eu/users/hongminhee/statuses/112341925069749583/replies",
        "@type": [
          "https://www.w3.org/ns/activitystreams#Collection"
        ],
        "https://www.w3.org/ns/activitystreams#first": [
          {
            "@type": [
              "https://www.w3.org/ns/activitystreams#CollectionPage"
            ],
            "https://www.w3.org/ns/activitystreams#items": [
              {
                "@id": "https://todon.eu/users/hongminhee/statuses/112343493232608516"
              }
            ],
            "https://www.w3.org/ns/activitystreams#next": [
              {
                "@id": "https://todon.eu/users/hongminhee/statuses/112341925069749583/replies?min_id=112343493232608516&page=true"
              }
            ],
            "https://www.w3.org/ns/activitystreams#partOf": [
              {
                "@id": "https://todon.eu/users/hongminhee/statuses/112341925069749583/replies"
              }
            ]
          }
        ]
      }
    ],
    "https://www.w3.org/ns/activitystreams#sensitive": [
      {
        "@value": false
      }
    ],
    "https://www.w3.org/ns/activitystreams#to": [
      {
        "@id": "https://www.w3.org/ns/activitystreams#Public"
      }
    ],
    "https://www.w3.org/ns/activitystreams#url": [
      {
        "@id": "https://todon.eu/@hongminhee/112341925069749583"
      }
    ]
  }
]
~~~~

[expanded JSON-LD]: https://www.w3.org/TR/json-ld/#expanded-document-form

### `-r`/`--raw`: Raw JSON

*This option is available since Fedify 0.15.0.*

> [!NOTE]
> This option is mutually exclusive with `-c`/`--compact` and `-e`/`--expanded`.

You can also output the fetched object in the raw JSON format by using
the `-r`/`--raw` option:

~~~~ sh
fedify lookup --raw https://todon.eu/@hongminhee/112341925069749583
~~~~

The output will be like the below:

~~~~ json
{
  "@context": [
    "https://www.w3.org/ns/activitystreams",
    {
      "ostatus": "http://ostatus.org#",
      "atomUri": "ostatus:atomUri",
      "inReplyToAtomUri": "ostatus:inReplyToAtomUri",
      "conversation": "ostatus:conversation",
      "sensitive": "as:sensitive",
      "toot": "http://joinmastodon.org/ns#",
      "votersCount": "toot:votersCount",
      "blurhash": "toot:blurhash",
      "focalPoint": {
        "@container": "@list",
        "@id": "toot:focalPoint"
      },
      "Hashtag": "as:Hashtag"
    }
  ],
  "id": "https://todon.eu/users/hongminhee/statuses/112341925069749583",
  "type": "Note",
  "summary": null,
  "inReplyTo": null,
  "published": "2024-04-27T07:08:57Z",
  "url": "https://todon.eu/@hongminhee/112341925069749583",
  "attributedTo": "https://todon.eu/users/hongminhee",
  "to": [
    "https://www.w3.org/ns/activitystreams#Public"
  ],
  "cc": [
    "https://todon.eu/users/hongminhee/followers"
  ],
  "sensitive": false,
  "atomUri": "https://todon.eu/users/hongminhee/statuses/112341925069749583",
  "inReplyToAtomUri": null,
  "conversation": "tag:todon.eu,2024-04-27:objectId=90184788:objectType=Conversation",
  "content": "<p>I&#39;m working on adding a CLI toolchain to <a href=\"https://todon.eu/tags/Fedify\" class=\"mention hashtag\" rel=\"tag\">#<span>Fedify</span></a> to help with debugging.  The first feature I implemented is the ActivityPub object lookup.</p><p>Here&#39;s a demo.</p><p><a href=\"https://todon.eu/tags/fedidev\" class=\"mention hashtag\" rel=\"tag\">#<span>fedidev</span></a> <a href=\"https://todon.eu/tags/ActivityPub\" class=\"mention hashtag\" rel=\"tag\">#<span>ActivityPub</span></a></p>",
  "contentMap": {
    "en": "<p>I&#39;m working on adding a CLI toolchain to <a href=\"https://todon.eu/tags/Fedify\" class=\"mention hashtag\" rel=\"tag\">#<span>Fedify</span></a> to help with debugging.  The first feature I implemented is the ActivityPub object lookup.</p><p>Here&#39;s a demo.</p><p><a href=\"https://todon.eu/tags/fedidev\" class=\"mention hashtag\" rel=\"tag\">#<span>fedidev</span></a> <a href=\"https://todon.eu/tags/ActivityPub\" class=\"mention hashtag\" rel=\"tag\">#<span>ActivityPub</span></a></p>"
  },
  "attachment": [
    {
      "type": "Document",
      "mediaType": "video/mp4",
      "url": "https://todon.eu/system/media_attachments/files/112/341/916/300/016/369/original/f83659866f94054f.mp4",
      "name": "The demo video on my terminal",
      "blurhash": "U87_4lWB_3WBt7bHazWV~qbHaybFozj[ayfj",
      "width": 1092,
      "height": 954
    }
  ],
  "tag": [
    {
      "type": "Hashtag",
      "href": "https://todon.eu/tags/fedify",
      "name": "#fedify"
    },
    {
      "type": "Hashtag",
      "href": "https://todon.eu/tags/fedidev",
      "name": "#fedidev"
    },
    {
      "type": "Hashtag",
      "href": "https://todon.eu/tags/activitypub",
      "name": "#activitypub"
    }
  ],
  "replies": {
    "id": "https://todon.eu/users/hongminhee/statuses/112341925069749583/replies",
    "type": "Collection",
    "first": {
      "type": "CollectionPage",
      "next": "https://todon.eu/users/hongminhee/statuses/112341925069749583/replies?min_id=112343493232608516&page=true",
      "partOf": "https://todon.eu/users/hongminhee/statuses/112341925069749583/replies",
      "items": [
        "https://todon.eu/users/hongminhee/statuses/112343493232608516"
      ]
    }
  }
}
~~~~

### `--jq`: Filter with jq

*This option is available since Fedify 2.5.0.*

> [!NOTE]
> This option is mutually exclusive with
> [`-Q`/`--jq-raw`](#q-jq-raw-filter-with-jq-and-print-raw-strings).

The `--jq` option applies a [jq] filter to the fetched object and prints its
results.  The filter runs inside the `fedify` command, so you don't need to
install jq:

~~~~ sh
fedify lookup --raw --jq '.attachment[0] | {type, url}' https://todon.eu/@hongminhee/112341925069749583
~~~~

Each result is printed as JSON on its own line:

~~~~ json
{"type":"Document","url":"https://todon.eu/system/media_attachments/files/112/341/916/300/016/369/original/f83659866f94054f.mp4"}
~~~~

The filter needs one of the JSON-LD output formats: `-r`/`--raw`,
`-C`/`--compact`, or `-e`/`--expand`.  You can also set `defaultFormat` in the
`[lookup]` section of the [configuration file](#configuration-file).
The filter receives the same JSON-LD document that the chosen format would
print, and its shape depends on the object.  A property such as `attributedTo`
can hold a URL, an embedded object, or an array of them.  This filter prints
the `id` if `attributedTo` is an embedded object, or `attributedTo` itself
otherwise:

~~~~ sh
fedify lookup --raw --jq '.attributedTo | if type == "object" then .id else . end' https://todon.eu/@hongminhee/112341925069749583
~~~~

> [!TIP]
> Prefer `--compact` when traversing a collection.  With `--raw`, items that
> are embedded in the collection can have full IRIs as property names, such as
> `https://www.w3.org/ns/activitystreams#content` instead of `content`.

When there are multiple objects, for example with
[`-t`/`--traverse`](#t-traverse-traverse-the-collection), the filter is applied
to each of them separately, in output order.  No separator is printed between
their results unless you give
[`-s`/`--separator`](#s-separator-output-separator) on the command line.  A
filter without results, such as `empty`, prints nothing.

An invalid filter is reported before anything is fetched.  If a filter fails on
an object, the command prints the results before the failure, reports the error
on stderr, and exits with status 1 without processing the remaining objects.
[`-S`/`--suppress-errors`](#s-suppress-errors-suppress-partial-errors-during-traversal-or-recursion)
does not suppress these errors.  If the jq engine itself crashes, for example
because of endless recursion, results for the object being processed are lost,
but those for earlier objects are kept.

With [`-o`/`--output`](#o-output-output-file-path), results are written to
the file instead of stdout.  If the lookup succeeds without any results,
the file is left empty.  If the command fails before the first result,
an existing file stays as it was.

Messages from jq functions such as `debug` go to stderr, and so do the logs
that the global `--debug` option prints when a filter is given.

> [!TIP]
> [`-T`/`--timeout`](#t-timeout-request-timeout) limits requests, not filters.
> Press <kbd>Ctrl</kbd>+<kbd>C</kbd> to stop a filter that never ends.

[jq]: https://jqlang.org/

### `-Q`/`--jq-raw`: Filter with jq and print raw strings

*This option is available since Fedify 2.5.0.*

> [!NOTE]
> This option is mutually exclusive with [`--jq`](#jq-filter-with-jq).

The `-Q`/`--jq-raw` option works like [`--jq`](#jq-filter-with-jq), but prints
strings without JSON quotes and escapes, keeping their whitespace and line
breaks.  For example, the following command prints the original source text of
a post:

~~~~ sh
fedify lookup --raw --jq-raw '.source.content' https://hollo.social/@hongminhee/01a2262a-7d7b-7af9-929b-9a45ac05e6d3
~~~~

Other values are printed as JSON, and an empty string is printed as a blank
line.

> [!CAUTION]
> Strings are printed exactly as the remote server sent them, including any
> terminal control sequences.  To avoid sending them to your terminal, save
> the results to a file with [`-o`/`--output`](#o-output-output-file-path).

### `-a`/`--authorized-fetch`: Authorized fetch

You can also use the `-a`/`--authorized-fetch` option to fetch the object with
authentication.  Under the hood, this option generates a one-time key pair,
spins up a temporary ActivityPub server to serve the public key, and signs
the request with the private key.

Here's an example where the `fedify lookup` fails due to the object being
protected:

~~~~ sh
fedify lookup @tchambers@indieweb.social
~~~~

The above command will output the below error:

~~~~
Failed to fetch the object.
It may be a private object.  Try with -a/--authorized-fetch.
~~~~

However, you can fetch the object with the `-a`/`--authorized-fetch` option:

~~~~ sh
fedify lookup --authorized-fetch @tchambers@indieweb.social
~~~~

This time, the above command will output the object successfully:

~~~~
Person {
  id: URL "https://indieweb.social/users/tchambers",
  attachments: [
    PropertyValue {
      name: "Indieweb Site",
      value: '<a href="http://www.timothychambers.net" target="_blank" rel="nofollow noopener noreferrer me" trans'... 128 more characters
    },
    PropertyValue {
      name: "Gravatar",
      value: '<a href="https://en.gravatar.com/tchambers" target="_blank" rel="nofollow noopener noreferrer me" tr'... 134 more characters
    },
    PropertyValue {
      name: "Threads",
      value: '<a href="https://www.threads.net/@timothyjchambers" target="_blank" rel="nofollow noopener noreferre'... 150 more characters
    },
    PropertyValue {
      name: "GitHub",
      value: '<a href="https://github.com/Timothyjchambers" target="_blank" rel="nofollow noopener noreferrer me" '... 138 more characters
    }
  ],
  name: "Tim Chambers",
  icon: Image {
    url: URL "https://cdn.masto.host/indiewebsocial/accounts/avatars/000/000/002/original/5de753df6fe336d5.png",
    mediaType: "image/png"
  },
  image: Image {
    url: URL "https://cdn.masto.host/indiewebsocial/accounts/headers/000/000/002/original/38c44f4142b84cf4.png",
    mediaType: "image/png"
  },
  published: 2019-08-30T00:00:00Z,
  summary: "<p>Technologist, writer, admin of indieweb.social. Fascinated by how new politics impacts technology"... 346 more characters,
  url: URL "https://indieweb.social/@tchambers",
  preferredUsername: "tchambers",
  publicKey: CryptographicKey {
    id: URL "https://indieweb.social/users/tchambers#main-key",
    owner: URL "https://indieweb.social/users/tchambers",
    publicKey: CryptoKey {
      type: "public",
      extractable: true,
      algorithm: {
        name: "RSASSA-PKCS1-v1_5",
        modulusLength: 2048,
        publicExponent: Uint8Array(3) [ 1, 0, 1 ],
        hash: { name: "SHA-256" }
      },
      usages: [ "verify" ]
    }
  },
  manuallyApprovesFollowers: false,
  inbox: URL "https://indieweb.social/users/tchambers/inbox",
  outbox: URL "https://indieweb.social/users/tchambers/outbox",
  following: URL "https://indieweb.social/users/tchambers/following",
  followers: URL "https://indieweb.social/users/tchambers/followers",
  endpoints: Endpoints { sharedInbox: URL "https://indieweb.social/inbox" },
  discoverable: true,
  memorial: false,
  indexable: true
}
~~~~

### `--first-knock`: First-knock spec for `-a`/`--authorized-fetch`

*This option is available since Fedify 1.6.0.*

The `--first-knock` option is used to specify which HTTP Signatures spec to
try first when using the `-a`/`--authorized-fetch` option.  The ActivityPub
ecosystem currently uses different versions of HTTP Signatures specifications,
and the [double-knocking] technique (trying one version, then falling back to
another if rejected) allows for better compatibility across servers.

Available options are:

`draft-cavage-http-signatures-12`
:   [HTTP Signatures], which is obsolete but still widely adopted in
    the fediverse as of May 2025.

`rfc9421` (default)
:   [RFC 9421]: HTTP Message Signatures, which is the final revision of
    the specification and is recommended, but not yet widely adopted
    in the fediverse as of June 2025.

If the first signature attempt fails, Fedify will automatically try the other
specification format, implementing the [double-knocking] technique described in
the [ActivityPub HTTP Signatures] specification.

[double-knocking]: https://swicg.github.io/activitypub-http-signature/#how-to-upgrade-supported-versions
[HTTP Signatures]: https://datatracker.ietf.org/doc/html/draft-cavage-http-signatures-12
[RFC 9421]: https://www.rfc-editor.org/rfc/rfc9421
[ActivityPub HTTP Signatures]: https://swicg.github.io/activitypub-http-signature/

### `--tunnel-service`: Tunneling service for `-a`/`--authorized-fetch`

The `--tunnel-service` option is used to specify which tunneling service to use
when using the `-a`/`--authorized-fetch` option.  The authorized fetch feature
requires a temporary server to be exposed to the public internet, and this
option allows you to choose the tunneling service.  Available services can be
found in the output of the `fedify lookup --help` command.  For example, to use
fedify.com.es as the tunneling service:

~~~~ sh
fedify lookup --authorized-fetch --tunnel-service fedify.com.es @user@example.com
~~~~

### `-u`/`--user-agent`: Custom `User-Agent` header

*This option is available since Fedify 1.3.0.*

By default, the `fedify lookup` command sends the `User-Agent` header with the
value `Fedify/1.3.0 (Node.js/v22.10.0)` (runtime and version numbers may
vary).  You can specify a custom `User-Agent` header by using the
`-u`/`--user-agent` option.  For example, to send the `User-Agent` header with
the value `MyApp/1.0`, run the below command:

~~~~ sh
fedify lookup --user-agent MyApp/1.0 @fedify@hollo.social
~~~~

### `-p`/`--allow-private-address`: Allow private IP addresses

URLs explicitly provided on the command line always allow private or
localhost addresses, so local servers can be looked up without any extra
flags:

~~~~ sh
fedify lookup http://localhost:8000/users/alice
~~~~

The `-p`/`--allow-private-address` option additionally allows private
addresses for URLs discovered during traversal or recursive object fetches.
It only affects discovered URLs used by
[`-t`/`--traverse`](#t-traverse-traverse-the-collection) and
[`--recurse`](#recurse-recurse-through-object-relationships), since URLs
embedded in remote responses are otherwise rejected to mitigate SSRF
attacks against private addresses.  Recursive JSON-LD `@context` URLs are
still blocked even when this option is enabled.

~~~~ sh
fedify lookup --traverse --allow-private-address http://localhost:8000/users/alice/outbox
fedify lookup --recurse=replyTarget --allow-private-address http://localhost:8000/notes/1
~~~~

### `--gateway`: Gateways of portable objects

*This option is available since Fedify 2.4.0.*

The `--gateway` option specifies an [FEP-ef61] gateway to look up the portable
objects given on the command line from, instead of the gateways in their
`@gateway` location hints.  A gateway is an HTTP(S) origin without a path,
query, or fragment.  This option can be specified multiple times, and the
gateways are tried in order:

~~~~ sh
fedify lookup --gateway https://a.example --gateway https://b.example 'ap://did:key:z6Mk.../actor'
~~~~

With [`-t`/`--traverse`](#t-traverse-traverse-the-collection), the gateways are
also used for the pages and items of the collection.  With
[`--recurse`](#recurse-recurse-through-object-relationships), they are used for
a linked portable object only if it has no `@gateway` location hints of its
own.

Note that the documents a gateway returns are still verified; a gateway given
by this option is not trusted more than others.  Documents that the command
discovers while verifying a portable object, such as the owner of a portable
collection, follow the
[`-p`/`--allow-private-address`](#p-allow-private-address-allow-private-ip-addresses)
option like other discovered URLs.

### `-s`/`--separator`: Output separator

*This option is available since Fedify 1.3.0.*

You can specify the separator between the outputs when looking up multiple
objects at once by using the `-s`/`--separator` option.  For example, to use
the separator `====` between the outputs, run the below command:

~~~~ sh
fedify lookup -s ==== @fedify@hollo.social @hongminhee@fosstodon.org
~~~~

It does not affect the output when looking up a single object.

With [`--jq`](#jq-filter-with-jq) or
[`-Q`/`--jq-raw`](#q-jq-raw-filter-with-jq-and-print-raw-strings), a separator
is printed only if you give this option on the command line; the one in
the configuration file is ignored.  It goes between objects that have results,
not between the results of one object.

> [!TIP]
> The separator is also used when looking up a collection object with the
> [`-t`/`--traverse`](#t-traverse-traverse-the-collection) option.

### `--reverse`: Reverse output order

*This option is available since Fedify 2.1.0.*

The `--reverse` option reverses the output order of fetched results.
It affects output order only, and does not change lookup semantics.

~~~~ sh
fedify lookup @fedify@hollo.social @hongminhee@fosstodon.org --reverse
fedify lookup --traverse https://fosstodon.org/users/hongminhee/outbox --reverse
fedify lookup --recurse=replyTarget https://hollo.social/@fedify/019c8522-b247-79d3-b0e7-c6a2293bb1cf --reverse
~~~~

When using `--reverse`, `fedify lookup` buffers results before printing.
This may increase memory usage for large traversals or long recursion chains.

### `-o`/`--output`: Output file path

*This option is available since Fedify 1.8.0.*

You can specify the output file path to save lookup results, instead of
printing results to stdout. For example, to save the retrieved information
about the specified objects to a given path, run the command below:

~~~~ sh
fedify lookup -o actors.json @fedify@hollo.social @hongminhee@fosstodon.org
~~~~

### `-T`/`--timeout`: Request timeout

*This option is available since Fedify 1.9.0.*

Since Fedify 2.0.37, each built-in document or context loader call has a
10-second timeout.  The `-T`/`--timeout` option takes seconds, including
fractional values, and overrides this default for both ordinary and
authenticated fetches.  Redirects and response body reads share the same
deadline.  The option applies to the document loaders.  WebFinger discovery
has its own timing.

For example, to allow 20 seconds per loader call, run the following command:

~~~~ sh
fedify lookup --timeout 20 @fedify@hollo.social
~~~~


`fedify inbox`: Ephemeral inbox server
--------------------------------------

The `fedify inbox` command is used to spin up an ephemeral server that serves
the ActivityPub inbox with a one-time actor, through a short-lived public DNS
with HTTPS. This is useful when you want to test and debug the outgoing
activities of your server.  To start an ephemeral inbox server,
run the below command:

~~~~ sh
fedify inbox
~~~~

If it goes well, you will see the output like the below (without termination;
press <kbd>^C</kbd> to stop the server):

~~~~
✔ The ephemeral ActivityPub server is up and running: https://f9285cf4974c86.lhr.life/
✔ Sent follow request to @faguscus_dashirniul@activitypub.academy.
╭───────────────┬─────────────────────────────────────────╮
│ Actor handle: │ i@f9285cf4974c86.lhr.life               │
├───────────────┼─────────────────────────────────────────┤
│    Actor URI: │ https://f9285cf4974c86.lhr.life/i       │
├───────────────┼─────────────────────────────────────────┤
│  Actor inbox: │ https://f9285cf4974c86.lhr.life/i/inbox │
├───────────────┼─────────────────────────────────────────┤
│ Shared inbox: │ https://f9285cf4974c86.lhr.life/inbox   │
╰───────────────┴─────────────────────────────────────────╯
~~~~

Although the given URIs and handle are short-lived, they are anyway publicly
dereferenceable until the server is terminated.  You can use these URIs and
handle to test and debug the outgoing activities of your server.

If any incoming activities are received, the server will log them to the
console:

~~~~
╭────────────────┬─────────────────────────────────────╮
│     Request #: │ 2                                   │
├────────────────┼─────────────────────────────────────┤
│ Activity type: │ Follow                              │
├────────────────┼─────────────────────────────────────┤
│  HTTP request: │ POST /i/inbox                       │
├────────────────┼─────────────────────────────────────┤
│ HTTP response: │ 202                                 │
├────────────────┼─────────────────────────────────────┤
│        Details │ https://f9285cf4974c86.lhr.life/r/2 │
╰────────────────┴─────────────────────────────────────╯
~~~~

You can also see the details of the incoming activities by visiting the
`/r/:id` endpoint of the server in your browser:

![The details of the incoming activities](cli/fedify-inbox-web.png)

### `-f`/`--follow`: Follow an actor

The `-f`/`--follow` option is used to follow an actor.  You can specify the
actor handle or URI to follow.  For example, to follow the actor with the
handle *@john@doe.com* and *@jane@doe.com*, run the below command:

~~~~ sh
fedify inbox -f @john@doe.com -f @jane@doe.com
~~~~

Since Fedify 2.4.0, you can also follow an [FEP-ef61] portable actor by its
`ap:` or `ap+ef61:` ID or its compatible identifier, in the same way as
[`fedify lookup`](#looking-up-portable-objects) looks it up.  For a portable ID
without `@gateway` location hints, specify its gateways with the `--gateway`
option:

~~~~ sh
fedify inbox -f 'ap://did:key:z6Mk.../actor' --gateway https://example.com
~~~~

> [!NOTE]
> Although `-f`/`--follow` option sends `Follow` activities to the specified
> actors, it does not guarantee that they will accept the follow requests.
> If the actors accept the follow requests, you will receive the `Accept`
> activities in the inbox server, and the server will log them to the console:
>
> ~~~~
> ╭────────────────┬─────────────────────────────────────╮
> │     Request #: │ 0                                   │
> ├────────────────┼─────────────────────────────────────┤
> │ Activity type: │ Accept                              │
> ├────────────────┼─────────────────────────────────────┤
> │  HTTP request: │ POST /i/inbox                       │
> ├────────────────┼─────────────────────────────────────┤
> │ HTTP response: │ 202                                 │
> ├────────────────┼─────────────────────────────────────┤
> │        Details │ https://f9285cf4974c86.lhr.life/r/0 │
> ╰────────────────┴─────────────────────────────────────╯
> ~~~~

### `-a`/`--accept-follow`: Accept follow requests

The `-a`/`--accept-follow` option is used to accept follow requests from
actors.  You can specify the actor handle or URI to accept follow requests.
Or you can accept all follow requests by specifying the wildcard `*`.
For example, to accept follow requests from the actor with the handle
*@john@doe.com* and *@jane@doe.com*, run the below command:

~~~~ sh
fedify inbox -a @john@doe.com -a @jane@doe.com
~~~~

When the follow requests are received from the specified actors, the server
will immediately send the `Accept` activities to them.  Otherwise, the server
will just log the `Follow` activities to the console without sending the
`Accept` activities.

Since Fedify 2.4.0, an [FEP-ef61] portable actor can also be specified by its
`ap:` or `ap+ef61:` ID or its compatible identifier.  Any of them matches the
actor regardless of `@gateway` location hints and the gateway of a compatible
identifier:

~~~~ sh
fedify inbox -a 'ap://did:key:z6Mk.../actor'
~~~~

### `-T`/`--no-tunnel`: Local server without tunneling

The `-T`/`--no-tunnel` option is used to disable the tunneling feature of the
inbox server.  By default, the inbox server tunnels the local server to the
public internet, so that the server is accessible from the outside.  If you
want to disable the tunneling feature, run the below command:

~~~~ sh
fedify inbox --no-tunnel
~~~~

It would be useful when you want to test the server locally but are worried
about the security implications of exposing the server to the public internet.

> [!NOTE]
> If you disable the tunneling feature, the ephemeral ActivityPub instance will
> be served via HTTP instead of HTTPS.

### `--tunnel-service`: Tunneling service

The `--tunnel-service` option is used to specify which tunneling service to use
for exposing the ephemeral inbox server to the public internet.  Available
services can be found in the output of the `fedify inbox --help` command.
For example, to use fedify.com.es as the tunneling service:

~~~~ sh
fedify inbox --tunnel-service fedify.com.es
~~~~

> [!NOTE]
> This option cannot be used together with `-T`/`--no-tunnel`.

### `-A`/`--authorized-fetch`: Authorized fetch mode

The `-A`/`--authorized-fetch` option enables authorized fetch mode on the
ephemeral inbox server.  When enabled, incoming requests without valid HTTP
Signatures are rejected with `401 Unauthorized`.

~~~~ sh
fedify inbox --authorized-fetch
~~~~

This is useful for testing whether your ActivityPub server correctly signs
its outgoing requests, as many instances in the fediverse (such as Mastodon
with secure mode) require valid signatures.


`fedify nodeinfo`: Visualizing an instance's NodeInfo
-----------------------------------------------------

*This command is available since Fedify 1.8.0.*

*The `fedify node` alias is deprecated and will be removed in version 2.0.0.*

![The result of fedify lookup fosstodon.org. The NodeInfo document is
visualized along with the favicon.](cli/fedify-nodeinfo.png)

The `fedify nodeinfo` command fetches the given instance's [NodeInfo] document
and visualizes it in [`neofetch`]-style.  The argument can be either a bare
hostname or a full URL.  SVG favicons are rasterized, but `<text>` elements
are not drawn because the rasterizer loads no fonts, and a text-only SVG falls
back to `/favicon.ico`.

> [!TIP]
> Not all instances provide the NodeInfo document.  If the given instance does
> not provide the NodeInfo document, the command will output an error message.

[NodeInfo]: https://nodeinfo.diaspora.software/
[`neofetch`]: https://github.com/dylanaraps/neofetch

### `-r`/`--raw`: Raw JSON

> [!NOTE]
> This option is mutually exclusive with `-b`/`--best-effort`, `--no-favicon`
> and `-m`/`--metadata`.

You can also output the fetched NodeInfo document in the raw JSON format by
using the `-r`/`--raw` option:

~~~~ sh
fedify nodeinfo --raw fosstodon.org
~~~~

The output will be like the below:

~~~~ json
{
  "version": "2.0",
  "software": {
    "name": "mastodon",
    "version": "4.4.2"
  },
  "protocols": [
    "activitypub"
  ],
  "services": {
    "outbound": [],
    "inbound": []
  },
  "usage": {
    "users": {
      "total": 62444,
      "activeMonth": 8788,
      "activeHalfyear": 14000
    },
    "localPosts": 4335412
  },
  "openRegistrations": false,
  "metadata": {
    "nodeName": "Fosstodon",
    "nodeDescription": "Fosstodon is an invite only Mastodon instance that is open to those who are interested in technology; particularly free & open source software.\r\n\r\nIf you wish to join, contact us for an invite."
  }
}
~~~~

### `-b`/`--best-effort`: Parsing with best effort

> [!NOTE]
> This option is mutually exclusive with `-r`/`--raw`.

The `-b`/`--best-effort` option is used to parse the NodeInfo document with
best effort.  If the NodeInfo document is not well-formed, the option will
try to parse it as much as possible.

### `--no-favicon`: Disabling favicon fetching

> [!NOTE]
> This option is mutually exclusive with `-r`/`--raw`.

The `--no-favicon` option is used to disable fetching the favicon of the
instance.

### `-m`/`--metadata`: Showing metadata

> [!NOTE]
> This option is mutually exclusive with `-r`/`--raw`.

The `-m`/`--metadata` option is used to show the extra metadata of the NodeInfo,
i.e., the `metadata` field of the document.

### `-u`/`--user-agent`: Custom `User-Agent` header

*This option is available since Fedify 1.3.0.*

By default, the `fedify nodeinfo` command sends the `User-Agent` header with the
value `Fedify/1.3.0 (Node.js/v22.10.0)` (runtime and version numbers may
vary).  You can specify a custom `User-Agent` header by using the
`-u`/`--user-agent` option.  For example, to send the `User-Agent` header with
the value `MyApp/1.0`, run the below command:

~~~~ sh
fedify nodeinfo --user-agent MyApp/1.0 mastodon.social
~~~~

### `-T`/`--timeout`: NodeInfo lookup deadline

The NodeInfo lookup defaults to a 10-second timeout.  Use `-T`/`--timeout` to
allow a different number of seconds for discovery, redirects, and reading the
document.  A timeout reports an error distinct from a missing or invalid
NodeInfo document:

~~~~ sh
fedify nodeinfo --timeout 30 mastodon.social
~~~~


`fedify relay`: Running an ephemeral ActivityPub relay server
-------------------------------------------------------------

*This command is available since Fedify 2.0.0.*

The `fedify relay` command is used to spin up an ephemeral ActivityPub relay
server that forwards activities between federated instances.  The server can use
either [Mastodon] or [LitePub] compatible relay protocol.

To start a relay server, you must specify the relay protocol using the
`-p`/`--protocol` option:

~~~~ sh
fedify relay -p mastodon
~~~~

If it goes well, you will see the output like the below (without termination;
press <kbd>^C</kbd> to stop the server):

~~~~
✔ Relay server is running: https://f9285cf4974c86.lhr.life/
╭───────────────┬──────────────────────────────────────────╮
│    Actor URI: │ https://f9285cf4974c86.lhr.life/actor    │
├───────────────┼──────────────────────────────────────────┤
│ Shared Inbox: │ https://f9285cf4974c86.lhr.life/inbox    │
├───────────────┼──────────────────────────────────────────┤
│     Protocol: │ mastodon                                 │
├───────────────┼──────────────────────────────────────────┤
│         Name: │ Fedify Relay                             │
├───────────────┼──────────────────────────────────────────┤
│      Storage: │ in-memory                                │
╰───────────────┴──────────────────────────────────────────╯

Press ^C to stop the relay server.
~~~~

By default, the relay server is tunneled to the public internet so that
external instances can connect to it.

[Mastodon]: https://joinmastodon.org/
[LitePub]: https://litepub.social/

### `-p`/`--protocol`: Relay protocol

The `-p`/`--protocol` option specifies which relay protocol to use.
This option is required.  The available options are:

 -  `mastodon`: [Mastodon]-compatible relay protocol
 -  `litepub`: [LitePub]-compatible relay protocol

### `--persistent`: Persistent storage

The `--persistent` option specifies a path to a SQLite database file for
persistent storage.  If not specified, the relay uses in-memory storage which
is lost when the server stops.

~~~~ sh
fedify relay -p mastodon --persistent relay.db
~~~~

### `-P`/`--port`: Local port

The `-P`/`--port` option specifies the local port to listen on.  By default,
it listens on port 8000.

~~~~ sh
fedify relay -p mastodon -P 3000
~~~~

### `-n`/`--name`: Relay display name

The `-n`/`--name` option specifies the relay display name.  By default, it is
`Fedify Relay`.

~~~~ sh
fedify relay -p mastodon -n "My Relay"
~~~~

### `-a`/`--accept-follow`: Accept follow requests

The `-a`/`--accept-follow` option specifies which actors' follow requests to
accept.  The argument can be either an actor URI, a handle, or a wildcard (`*`).
This option can be specified multiple times.  If a wildcard is specified, all
follow requests will be accepted.  Since Fedify 2.4.0, an actor URI can also be
an [FEP-ef61] portable ID or a compatible identifier, which matches the actor
regardless of `@gateway` location hints and the gateway of a compatible
identifier.

~~~~ sh
fedify relay -p mastodon -a @john@doe.com -a @jane@doe.com
~~~~

### `-r`/`--reject-follow`: Reject follow requests

The `-r`/`--reject-follow` option specifies which actors' follow requests to
reject.  The argument can be either an actor URI, a handle, or a wildcard (`*`).
This option can be specified multiple times.  If a wildcard is specified, all
follow requests will be rejected.  As with `-a`/`--accept-follow`, an actor URI
can also be an [FEP-ef61] portable ID or a compatible identifier since Fedify
2.4.0.

~~~~ sh
fedify relay -p mastodon -r @spammer@example.com
~~~~

> [!NOTE]
> When both `-a`/`--accept-follow` and `-r`/`--reject-follow` are specified,
> a follow request is accepted only if the actor matches the accept list and
> does *not* match the reject list.

### `-T`/`--no-tunnel`: Local server without tunneling

The `-T`/`--no-tunnel` option disables the tunneling feature of the relay
server.  By default, the relay server tunnels the local server to the public
internet for external access.

~~~~ sh
fedify relay -p mastodon --no-tunnel
~~~~

> [!NOTE]
> If you disable the tunneling feature, the relay server will be served via
> HTTP instead of HTTPS.

### `--tunnel-service`: Tunneling service

The `--tunnel-service` option specifies which tunneling service to use for
exposing the relay server to the public internet.  Available services can be
found in the output of the `fedify relay --help` command.  For example, to use
fedify.com.es as the tunneling service:

~~~~ sh
fedify relay -p mastodon --tunnel-service fedify.com.es
~~~~

> [!NOTE]
> This option cannot be used together with `-T`/`--no-tunnel`.


`fedify tunnel`: Exposing a local HTTP server to the public internet
--------------------------------------------------------------------

*This command is available since Fedify 0.13.0.*

The `fedify tunnel` command is used to expose a local HTTP server to the public
internet using a secure tunnel.  It is useful when you want to test your
local ActivityPub server with the real-world ActivityPub instances.

To create a tunnel for a local server, for example, running on port 3000,
run the below command:

~~~~ sh
fedify tunnel 3000
~~~~

> [!TIP]
>
> The HTTP requests through the tunnel have the following headers:
>
> `X-Forwarded-For`
> :   The IP address of the client.
>
> `X-Forwarded-Proto`
> :   The protocol of the client, either `http` or `https`.
>
> `X-Forwarded-Host`
> :   The host of the public tunnel server.
>
> If you want to make your local server aware of these headers, you can use
> the [x-forwarded-fetch] middleware in front of your HTTP server.
>
> For more information, see [*How the `Federation` object recognizes the domain
> name*
> section](./manual/federation.md#how-the-federation-object-recognizes-the-domain-name)
> in the *Federation* document.

[x-forwarded-fetch]: https://github.com/dahlia/x-forwarded-fetch

### `-s`/`--service`/`--tunnel-service`: The tunneling service

The `-s`/`--service` option is used to specify the tunneling service to use.
The `--tunnel-service` is an alias for consistency with other commands that
support tunneling.  Available services can be found in the output of the
`fedify tunnel --help` command.  For example, to use fedify.com.es, run the
below command:

~~~~ sh
fedify tunnel --service fedify.com.es 3000
~~~~


`fedify webfinger`: Looking up a WebFinger resource
---------------------------------------------------

*This command is available since Fedify 1.8.0.*

The `fedify webfinger` command is used to look up a WebFinger resource by
resource URI or handle.  [WebFinger] is a protocol that allows discovery of
information about people and other entities on the Internet using simple web
requests.  This command is useful for debugging and testing WebFinger
implementations.

To look up a WebFinger resource, for example, for a user handle, run the
below command:

~~~~ sh
fedify webfinger @username@domain.com
~~~~

The output will be like the below:

~~~~ json
{
  "subject": "acct:username@domain.com",
  "aliases": [
    "https://domain.com/@username",
    "https://domain.com/users/username"
  ],
  "links": [
    {
      "rel": "http://webfinger.net/rel/profile-page",
      "type": "text/html",
      "href": "https://domain.com/@username"
    },
    {
      "rel": "self",
      "type": "application/activity+json",
      "href": "https://domain.com/users/username"
    }
  ]
}
~~~~

You can also look up a WebFinger resource by its URL.  For example, the below
command looks up a WebFinger resource by http or acct URL:

~~~~ sh
fedify webfinger https://domain.com/@username
fedify webfinger acct:username@domain.com
~~~~

Or, you can also look up multiple WebFinger resources at once.  For example,
the below command looks up multiple WebFinger resources:

~~~~ sh
fedify webfinger @user1@domain.com https://domain.com/@username acct:username@domain.com
~~~~

The outputs will be displayed sequentially, each preceded by a success message
indicating which resource was found.

[WebFinger]: https://tools.ietf.org/html/rfc7033

### Looking up portable actors

*This feature is available since Fedify 2.4.0.*

An [FEP-ef61] portable actor's ID, i.e., an `ap:` or `ap+ef61:` URI or
a compatible identifier, does not tell which server to ask for its WebFinger
resource.  Instead, the portable actor's WebFinger address consists of its
`preferredUsername` and the host of the first gateway in its `gateways`.  So
when a portable actor's ID is given, the command looks up the actor first, in
the same way as [`fedify lookup`](#looking-up-portable-objects) does, and then
looks up that WebFinger address:

~~~~ sh
fedify webfinger 'ap://did:key:z6Mk.../actor?@gateway=https%3A%2F%2Fexample.com'
fedify webfinger --gateway https://example.com 'ap://did:key:z6Mk.../actor'
~~~~

Since a portable actor could claim any WebFinger address, the command checks
whether the first ActivityStreams `self` link of the WebFinger response points
back to the actor.  If it does not, the command reports it as a failure, but
still prints the response for debugging.

The `--gateway` option specifies an FEP-ef61 gateway to look up a portable
actor from, instead of the gateways in its `@gateway` location hints.  It can
be specified multiple times.

### `-a`/`--user-agent`: Custom `User-Agent` header

By default, the `fedify webfinger` command sends the `User-Agent` header with
the value `Fedify/1.8.0 (Node.js/v22.10.0)` (runtime and version numbers may
vary).  You can specify a custom `User-Agent` header by using the
`-a`/`--user-agent` option. For example, to send the `User-Agent` header with
the value `MyApp/1.0`, run the below command:

~~~~ sh
fedify webfinger --user-agent MyApp/1.0 @username@domain.com
~~~~

### `-p`/`--allow-private-address`: Allow private IP addresses

The `-p`/`--allow-private-address` option is used to allow private IP addresses.
If you want to allow private IP addresses, run the below command:

~~~~ sh
fedify webfinger --allow-private-address @username@localhost
~~~~

Mostly useful for testing purposes.  *Do not use this in production.*

### `--max-redirection`: Maximum number of redirections

The `--max-redirection` option is used to control the maximum number of
redirections allowed during WebFinger lookups.  By default, it is set to 5.
It does not apply to looking up a [portable actor](#looking-up-portable-actors)
itself.
If you want to set a custom limit, run the below command:

~~~~ sh
# Use default redirection limit (5)
fedify webfinger @user@example.com

# Set custom redirection limit
fedify webfinger @user@example.com --max-redirection 3

# Disable redirections entirely
fedify webfinger @user@example.com --max-redirection 0
~~~~


Shell completions
-----------------

The `fedify` command supports shell completions for [Bash](#bash),
[Fish](#fish), and [Zsh](#zsh).

### Bash

To enable Bash completions add the following line to your profile file
(*~/.bashrc*, *~/.bash\_profile*, or *~/.profile*):

~~~~ bash
source <(fedify completions bash)
~~~~

### Fish

To enable Fish completions add the following line to your profile file
(*~/.config/fish/config.fish*):

~~~~ fish
source (fedify completions fish | psub)
~~~~

### Zsh

To enable Zsh completions add the following line to your profile file
(*~/.zshrc*):

~~~~ zsh
source <(fedify completions zsh)
~~~~

<!-- cSpell: ignore mentio fedidev Indieweb noreferre tchambers ostatus blurhash todon HaybFozj ayfj serveo psub fosstodon neofetch -->
