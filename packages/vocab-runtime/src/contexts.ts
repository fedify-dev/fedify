// Preloaded context documents
// https://github.com/fedify-dev/fedify/issues/74
// cSpell: disable

import activitystreams from "./contexts/activitystreams.json" with { type: "json" };
import cidV1Context from "./contexts/cid-v1.json" with { type: "json" };
import didV1 from "./contexts/did-v1.json" with { type: "json" };
import fep171b from "./contexts/fep-171b.json" with { type: "json" };
import fep22cd from "./contexts/fep-22cd.json" with { type: "json" };
import fep5711 from "./contexts/fep-5711.json" with { type: "json" };
import fep6757 from "./contexts/fep-6757.json" with { type: "json" };
import fep7aa9 from "./contexts/fep-7aa9.json" with { type: "json" };
import fepEf61 from "./contexts/fep-ef61.json" with { type: "json" };
import fepF799 from "./contexts/fep-f799.json" with { type: "json" };
import fires from "./contexts/fires.json" with { type: "json" };
import gotosocial from "./contexts/gotosocial.json" with { type: "json" };
import identityV1 from "./contexts/identity-v1.json" with { type: "json" };
import joinLemmyContext from "./contexts/join-lemmy.json" with { type: "json" };
import joinmastodon from "./contexts/joinmastodon.json" with { type: "json" };
import miscellany from "./contexts/miscellany.json" with { type: "json" };
import schemaorg from "./contexts/schemaorg.json" with { type: "json" };
import securityDataIntegrityV1 from "./contexts/security-data-integrity-v1.json" with { type: "json" };
import securityDataIntegrityV2 from "./contexts/security-data-integrity-v2.json" with { type: "json" };
import securityMultikeyV1 from "./contexts/security-multikey-v1.json" with { type: "json" };
import securityV1 from "./contexts/security-v1.json" with { type: "json" };
import webfinger from "./contexts/webfinger.json" with { type: "json" };
const preloadedContexts: Record<string, unknown> = {
  "https://www.w3.org/ns/activitystreams": activitystreams,
  "https://w3id.org/security/v1": securityV1,
  "https://w3id.org/security/data-integrity/v1": securityDataIntegrityV1,
  "https://w3id.org/security/data-integrity/v2": securityDataIntegrityV2,
  "https://www.w3.org/ns/did/v1": didV1,
  "https://w3id.org/security/multikey/v1": securityMultikeyV1,
  "https://w3id.org/identity/v1": identityV1,
  "https://purl.archive.org/socialweb/webfinger": webfinger,
  "http://schema.org/": schemaorg,
  "https://gotosocial.org/ns": gotosocial,
  "https://w3id.org/fep/171b": fep171b,
  "https://w3id.org/fep/22cd": fep22cd,
  "https://w3id.org/fep/5711": fep5711,
  "https://w3id.org/fep/f799": fepF799,

  // Controlled Identifiers v1.0 requires JSON-LD processors to treat this
  // context URL as already resolved.  We ship the official W3C context so that
  // controlled identifier documents can be processed without depending on the
  // availability of the remote context server.
  // See: https://www.w3.org/TR/cid-1.0/#json-ld-context
  //      https://github.com/fedify-dev/fedify/issues/932
  "https://www.w3.org/ns/cid/v1": cidV1Context,

  // The FEP-ef61 context.  The w3id.org URL redirects to Codeberg Pages, which
  // suffers recurring outages; while it is unreachable, every document
  // referencing this URL fails JSON-LD expansion before application handlers
  // run.  We ship a built-in copy so that portable objects can be processed
  // without depending on the availability of the remote context server.
  // See: https://w3id.org/fep/ef61
  //      https://github.com/fedify-dev/fedify/issues/982
  "https://w3id.org/fep/ef61": fepEf61,

  // The FEP-7aa9 context is hosted on Codeberg Pages, whose outages can
  // prevent actor documents from being parsed.  Resolve it locally so that
  // parsing does not depend on the remote context server's availability.
  // See: https://w3id.org/fep/7aa9
  //      https://github.com/fedify-dev/fedify/issues/1078
  "https://w3id.org/fep/7aa9": fep7aa9,

  // The FEP-6757 context is hosted on Codeberg Pages, whose outages can
  // prevent documents with license metadata from being parsed.  Resolve it
  // locally so parsing does not depend on the remote context server.
  // See: https://w3id.org/fep/6757
  //      https://github.com/fedify-dev/fedify/issues/1211
  "https://w3id.org/fep/6757": fep6757,

  // The FediMod FIRES context.  Its URL carries no version, so the published
  // document can change in place.  When it does, update this copy and the one
  // in packages/fixture/src/fixtures/fires.fedimod.org/ together, and check how
  // existing documents are read first: `recommendedFilters` has no `@id`
  // coercion here, and the format of its values is still being discussed.
  // See: https://fires.fedimod.org/
  //      https://github.com/fedimod/fires/issues/291
  //      https://github.com/fedify-dev/fedify/issues/1453
  "https://fires.fedimod.org/context/fires.jsonld": fires,

  // Lemmy's context document is served as application/json without the JSON-LD
  // context Link header.  The default document loader treats that as a regular
  // JSON response instead of a JSON-LD context, so every Lemmy activity that
  // references this URL fails before application handlers run.  We ship a
  // built-in copy here so Fedify can parse Lemmy-originated activities without
  // application-level document loader workarounds.
  // See: https://github.com/fedify-dev/fedify/issues/714
  "https://join-lemmy.org/context.json": joinLemmyContext,

  // Mastodon's "toot:" namespace.  The URL http://joinmastodon.org/ns has
  // *never* served a real JSON-LD context document—Mastodon has always inlined
  // these term definitions directly in every outgoing @context array.  However,
  // some ActivityPub implementations (e.g., Bonfire) put the bare URL in their
  // @context, which causes JSON-LD processors to try to dereference it and fail
  // with a 404.  We ship a built-in copy here so that Fedify can parse such
  // documents without a network round-trip to a URL that will never resolve.
  // See: https://github.com/mastodon/joinmastodon/issues/148
  //      https://github.com/fedify-dev/fedify/issues/630
  "http://joinmastodon.org/ns": joinmastodon,

  // The SWICG "ActivityPub Miscellaneous Terms" context.  Bridgy Fed (via
  // granary) references this URL in the @context of every activity it sends,
  // and other implementations use it as the recommended home for widely
  // deployed extension terms like as:Hashtag and as:sensitive.  It is served
  // through purl.archive.org (Internet Archive's PURL service), which suffers
  // recurring outages; while it is unreachable, every activity referencing
  // this URL fails JSON-LD expansion before application handlers run.  The
  // document is a deliberately stable, versioned SWICG deliverable, so we
  // ship a built-in copy.
  // See: https://swicg.github.io/miscellany/
  "https://purl.archive.org/miscellany": miscellany,
};

export default preloadedContexts;
