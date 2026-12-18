---
name: fep
description: >-
  Look up an FEP and explain how to implement it with Fedify. Use when the
  user asks about a specific FEP by ID (e.g., FEP-8fcf, FEP-1b12) or wants
  to implement a fediverse standard in their Fedify application.
argument-hint: <fep-id-or-url>
---

Look up “$ARGUMENTS” in the [Fediverse Enhancement Proposals] (FEPs)
and explain how to implement the proposal with Fedify.

[Fediverse Enhancement Proposals]: https://w3id.org/fep/


Normalization
-------------

Accept an FEP identifier or a known FEP document URL.  If the installed
CLI supports `fedify fep` (check `fedify fep --help`), pass the original
argument to `fedify fep show <fep> --raw`.  Use `fedify fep context <fep>`
for the attached JSON-LD, or `fedify fep cited-by <fep>` to find citations.
Use `--offline` when the lookup must use the local cache only.

For a cache-only request, stop if `fedify fep` is unavailable or the
offline lookup fails.  Report that the lookup could not be completed
from the local cache.

If network access is allowed and the local snapshot lacks the requested
proposal, retry the command with `--refresh`.  If the CLI or its `fep` command
is unavailable, or the proposal still cannot be retrieved, use the fallback
below.  Extract and lowercase the four hexadecimal digits to get `$ID`.
If the identifier is invalid, ask the user for an FEP ID or document URL.

If the `fep` MCP server is available, use `mcp__fep__get_fep` with slug
`$ID`.  Otherwise clone the proposals repository and read the file:

~~~~ bash
FEP_DIR="${TMPDIR:-${TEMP:-/tmp}}/fedify-fep-repo"
git clone https://codeberg.org/fediverse/fep.git "$FEP_DIR" 2>/dev/null \
  || git -C "$FEP_DIR" pull --ff-only
cat "$FEP_DIR/fep/$ID/fep-$ID.md"
~~~~


Summary
-------

Summarize: status, what problem it solves, and what extensions it defines
(new JSON-LD terms, HTTP endpoints, or activity shapes).


Fedify implementation
---------------------

Explain which Fedify APIs are relevant to the implementation: vocabulary
types in `@fedify/vocab`, custom context handling, dispatcher or inbox
listener patterns.

For draft [FEP-f799], `@fedify/vocab` provides `DeliverySuspension`,
`Collection.deliveryController`, and `controlledOrigins` on all five actor
classes.  `DeliverySuspension.suspensionStatus` uses the wire term `status`
and only the FEP-f799 IRI, independently of unrelated status vocabularies.
The default document loader resolves the FEP context locally.  These are
inert vocabulary tools: constructing or parsing them does not authenticate a
notice, verify controller authority, advertise a capability, or suspend
delivery. Validate the original JSON-LD before applying protocol decisions;
generated accessors can skip malformed values and hide multiplicity.

For raw FEP-f799 documents, use the tools in
`@fedify/fedify/delivery-suspension`:
`parseDeliverySuspensionDocument()`,
`parseDeliverySuspensionActivityDocument()`,
`parseActorControlMetadata()`, and `parseInboxControlMetadata()`.
These asynchronous parsers retain multiplicity and return detached raw and
expanded evidence.  Their default context loader resolves only preloaded
contexts; an explicit `contextLoader` must bound its own I/O.
Before expansion, context preflight applies a conservative work budget and
may reject valid JSON-LD outside the supported profile.
The parsers reject expanded `@included` outside `@value` literals and repeated
descriptions of inspected IDs, including across named graphs. Properties
asserted through `@reverse` for inspected IDs are rejected too. The duplicate
check covers the root node and, depending on the parser, the nodes directly
under an activity's `object` or an actor's `endpoints`. Descriptions of other
IDs, and references with only `@id` and an optional `@index`, may repeat. This
check treats `@value` payloads as opaque; other profile limits still apply.
Reference-only actor `endpoints` values stay unresolved even with an `@index`
annotation, which is retained in the evidence. Use
`parseDeliverySuspensionOrigin()` for root-origin identifiers and
`getDeliverySuspensionUrlOrigin()` for endpoint origins.  The origin helpers
apply IDNA2008 with a pinned Unicode 12.0 repertoire. Successful parsing
establishes shape consistency only.  Authentication, controller authority,
replay checks, and signed-state equality still require separate validation.  An
`Undo` result contains an unverified activity claim.

[FEP-f799]: https://w3id.org/fep/f799
