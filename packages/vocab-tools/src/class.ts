import {
  generateDecoder,
  generateEncoder,
  hasActorAssertionMethods,
} from "./codec.ts";
import {
  generateCloner,
  generateConstructor,
  generateDeepCloner,
} from "./constructor.ts";
import {
  generateDeepCloneDescriptor,
  generateDeepCloneHelpers,
} from "./deep-clone.ts";
import { generateContextHelpers } from "./context.ts";
import { generateFields } from "./field.ts";
import { generateInspector, generateInspectorPostClass } from "./inspector.ts";
import { generateProperties } from "./property.ts";
import {
  generateRawPropertyDescriptors,
  generateRawPropertyHelpers,
} from "./raw-property.ts";
import { generatePropertyArrayHelpers } from "./property-array.ts";
import {
  type PropertySchema,
  type TypeSchema,
  validateTypeSchemas,
} from "./schema.ts";
import { emitOverride } from "./type.ts";

const XSD_ANY_URI = "http://www.w3.org/2001/XMLSchema#anyURI";
const STRING_TYPES: ReadonlySet<string> = new Set([
  "http://www.w3.org/2001/XMLSchema#string",
  "http://www.w3.org/1999/02/22-rdf-syntax-ns#langString",
  "fedify:typedString",
]);
const FEDIFY_URL = "fedify:url";
const FEDIFY_ABSOLUTE_IRI = "fedify:absoluteIri";
const INTERNAL_RUNTIME_IMPORTS = [
  "compactJsonLdCache",
  "createScopedContextLoader",
  "getJsonLdContext",
  "getPortableActorGateways",
  "isTrustedIriOrigin",
  "normalizeJsonLdIris",
  "usesAuthenticatedContextLoader",
].join(",\n    ");
const PORTABLE_DEREFERENCE_IMPORTS = [
  "copyPortableProvenance",
  "createSnapshotContextLoader",
  "dereferencePortableIri",
  "getPortableResponseClaim",
  "getReferrerGateways",
  "isPortableIri",
  "isPortableMode",
  "isUnsecuredPortableObject",
  "isUnverifiedPortableClaim",
  "markUnverifiedPortableClaim",
  "mustDereferencePortableObject",
  "parseCompatibleEf61Reference",
  "type PortableResponseClaim",
  "recordPortableReferrer",
  "retargetPortableReferrer",
  "rejectMalformedCompatibleReference",
  "warnUnverifiableEmbeddedObject",
].join(",\n    ");
const RAW_PROPERTY_IMPORTS = [
  "copyJsonValue",
  "createRawPropertyEncodingOptions",
  "encodeNestedVocabularyValue",
  "expandRawPropertyValue",
  "RAW_PROPERTY_PROTOCOL",
  "RAW_PROPERTY_WRITE_PROTOCOL",
  "type RawPropertyWriteEntry",
  "writeRawPropertyValues",
  "type RawPropertyRequest",
  "readRawPropertyValues",
  "retainRawProperties",
  "type RetainedRawProperties",
].join(",\n    ");
const SIGNED_REPRESENTATION_IMPORTS = [
  "clearRetainedSignedRepresentation",
  "enterSignedValueScope",
  "resolveSignedValues",
  "retainedSignedValueRef",
].join(",\n    ");
const RUNTIME_IMPORTS = [
  "canParseDecimal",
  "type CryptoKeyLike",
  "decodeMultibase",
  "type Decimal",
  "type DocumentLoader",
  "encodeMultibase",
  "exportMultibaseKey",
  "exportSpki",
  "formatIri",
  "getDocumentLoader",
  "importMultibaseKey",
  "importPem",
  "isDecimal",
  "isGatewayUrl",
  "LanguageString",
  "normalizeLanguageTag",
  "parseDecimal",
  "parseGatewayUrl",
  "parseIri",
  "parseJsonLdId",
  "type PortableObjectVerifier",
  "type RawPropertyValue",
  "type RemoteDocument",
  "type VocabularyObject",
].join(",\n    ");

/**
 * Sorts the given types topologically so that the base types come before the
 * extended types.
 * @param types The types to sort.
 * @returns The sorted type URIs.
 */
export function sortTopologically(types: Record<string, TypeSchema>): string[] {
  const sorted: string[] = [];
  const visited = new Set<string>();
  const visiting = new Set<string>();
  for (const node of Object.values(types)) {
    visit(node);
  }
  return sorted;

  function visit(node: TypeSchema) {
    if (visited.has(node.uri)) return;
    if (visiting.has(node.uri)) {
      throw new Error(`Detected cyclic inheritance: ${node.uri}`);
    }
    visiting.add(node.uri);
    if (node.extends) visit(types[node.extends]);
    visiting.delete(node.uri);
    visited.add(node.uri);
    sorted.push(node.uri);
  }
}

async function* generateClass(
  typeUri: string,
  types: Record<string, TypeSchema>,
  moduleVarNames: ReadonlyMap<string, string>,
  decodeActorKeys: boolean,
): AsyncIterable<string> {
  const type = types[typeUri];
  yield `/** ${type.description.replaceAll("\n", "\n * ")}\n */\n`;
  if (type.extends) {
    const baseType = types[type.extends];
    yield `export class ${type.name} extends ${baseType.name} {\n`;
  } else {
    yield `export class ${type.name} implements VocabularyObject {\n`;
  }
  if (type.extends == null) {
    yield `
    readonly #documentLoader?: DocumentLoader;
    readonly #contextLoader?: DocumentLoader;
    readonly #tracerProvider?: TracerProvider;
    readonly #verifyPortableObject?: PortableObjectVerifier;
    readonly #warning?: {
      category: string[];
      message: string;
      values?: Record<string, unknown>;
    };
    #cachedJsonLd?: unknown;
    readonly #_baseUrl?: URL;
    #shouldCacheJsonLd = true;
    readonly id: URL | null;

    /**
     * Marks this object as a {@link VocabularyObject}.  It is always \`true\`.
     * @since 2.5.0
     */
    get "~fedify.vocab"(): true {
      return true;
    }

    protected get _documentLoader(): DocumentLoader | undefined {
      return this.#documentLoader;
    }

    protected get _contextLoader(): DocumentLoader | undefined {
      return this.#contextLoader;
    }

    protected get _tracerProvider(): TracerProvider | undefined {
        return this.#tracerProvider;
    }

    /**
     * Internal cross-package contract with @fedify/fedify and @fedify/testing,
     * which read this through \`Reflect.get()\` to pass an object's default
     * verifier on to its clones.  Keep this accessor name and its semantics
     * stable.
     */
    protected get _verifyPortableObject(): PortableObjectVerifier | undefined {
      return this.#verifyPortableObject;
    }

    protected get _warning(): {
        category: string[];
        message: string;
        values?: Record<string, unknown>;
      } | undefined {
      return this.#warning;
    }

    /**
     * Internal cross-package contract with @fedify/testing, which copies this
     * cache when attaching document loaders to an activity clone.  Keep this
     * accessor name and its getter/setter semantics stable.
     */
    protected get _cachedJsonLd(): unknown | undefined {
      return this.#cachedJsonLd;
    }

    protected set _cachedJsonLd(value: unknown | undefined) {
      this.#cachedJsonLd = value;
    }

    protected get _baseUrl(): URL | undefined {
      return this.#_baseUrl;
    }

    protected get _shouldCacheJsonLd(): boolean {
      return this.#shouldCacheJsonLd;
    }

    protected set _shouldCacheJsonLd(value: boolean) {
      this.#shouldCacheJsonLd = value;
    }

    protected static _shouldCacheDecodedJsonLd(value: unknown): boolean {
      if (value == null || typeof value !== "object") return true;
      if (!("_shouldCacheJsonLd" in value)) return true;
      return (value as { _shouldCacheJsonLd: boolean })._shouldCacheJsonLd;
    }
    `;
  }
  yield `
    /**
     * The type URI of {@link ${type.name}}: \`${typeUri}\`.
     */
    static ${emitOverride(typeUri, types)} get typeId(): URL {
      return new URL(${JSON.stringify(typeUri)});
    }
  `;
  for await (const code of generateFields(typeUri, types)) yield code;
  for await (const code of generateConstructor(typeUri, types)) yield code;
  for await (const code of generateCloner(typeUri, types)) yield code;
  for await (const code of generateDeepCloner(typeUri, types)) {
    yield code.replace(/[ \t]+$/gm, "");
  }
  for await (const code of generateDeepCloneDescriptor(typeUri, types)) {
    yield code.replace(/[ \t]+$/gm, "");
  }
  for await (const code of generateRawPropertyDescriptors(
    typeUri,
    types,
    moduleVarNames,
  )) {
    yield code.replace(/[ \t]+$/gm, "");
  }
  for await (const code of generateProperties(typeUri, types, moduleVarNames)) {
    yield code;
  }
  for await (const code of generateEncoder(typeUri, types)) yield code;
  for await (const code of generateDecoder(
    typeUri,
    types,
    moduleVarNames,
    decodeActorKeys,
  )) {
    yield code;
  }
  for await (const code of generateInspector(typeUri, types)) yield code;
  yield "}\n\n";
  for await (const code of generateInspectorPostClass(typeUri, types)) {
    yield code;
  }
}

function* generateEntityTypeHelpers(
  sortedTypeUris: string[],
  types: Record<string, TypeSchema>,
): Iterable<string> {
  const entityTypes = sortedTypeUris.flatMap((typeUri) =>
    types[typeUri].entity ? [{ name: types[typeUri].name, uri: typeUri }] : [],
  );
  const entityTypeNames = entityTypes.map((entityType) => entityType.name);
  const entityTypeUnion =
    entityTypeNames.length < 1
      ? " never"
      : `\n  | typeof ${entityTypeNames.join("\n  | typeof ")}`;
  yield `/**
 * Constructor types for all generated vocabulary entity classes.
 */
export type $EntityType =${entityTypeUnion};

const entityTypes: readonly $EntityType[] = [
`;
  for (const entityTypeName of entityTypeNames) {
    yield `  ${entityTypeName},\n`;
  }
  yield `];

const entityTypeSet: ReadonlySet<$EntityType> = new Set(entityTypes);

const entityTypeIds: ReadonlyMap<string, $EntityType> = new Map<string, $EntityType>(
  [
`;
  for (const entityType of entityTypes) {
    yield `    [${JSON.stringify(entityType.uri)}, ${entityType.name}],\n`;
  }
  yield `  ],
);

/**
 * Checks whether the given value is a generated vocabulary entity class.
 */
export function isEntityType(value: unknown): value is $EntityType {
  return entityTypeSet.has(value as $EntityType);
}

/**
 * Gets the generated vocabulary entity class for the given type URI.
 */
export function getEntityTypeById(id: string | URL): $EntityType | undefined {
  return entityTypeIds.get(typeof id === "string" ? id : id?.href);
}

`;
}

function canContainIriValue(
  property: PropertySchema,
  types: Record<string, TypeSchema>,
): boolean {
  return property.range.some(
    (typeUri) =>
      typeUri === XSD_ANY_URI ||
      typeUri === FEDIFY_URL ||
      typeUri === FEDIFY_ABSOLUTE_IRI ||
      types[typeUri]?.entity,
  );
}

/**
 * Checks whether a literal of the property is a string even if it looks like
 * an IRI.  Its IRI references are node objects, whose `@id` is normalized
 * regardless of the property.
 */
function readsLiteralAsString(property: PropertySchema): boolean {
  return (
    property.range.some((typeUri) => STRING_TYPES.has(typeUri)) &&
    !property.range.includes(FEDIFY_URL) &&
    !property.range.includes(FEDIFY_ABSOLUTE_IRI)
  );
}

function addKeys(
  keys: Set<string>,
  property: { uri: string; compactName?: string },
): void {
  keys.add(property.uri);
  if (property.compactName != null) keys.add(property.compactName);
}

function addPortableIriKeys(
  keys: Set<string>,
  property: PropertySchema,
  types: Record<string, TypeSchema>,
): void {
  if (!canContainIriValue(property, types) || readsLiteralAsString(property)) {
    return;
  }
  addKeys(keys, property);
  if (
    "redundantProperties" in property &&
    property.redundantProperties != null
  ) {
    for (const redundantProperty of property.redundantProperties) {
      addKeys(keys, redundantProperty);
    }
  }
}

/**
 * Generates the TypeScript classes from the given types.
 * @param types The types to generate classes from.
 * @returns The source code of the generated classes.
 */
export async function* generateClasses(
  types: Record<string, TypeSchema>,
): AsyncIterable<string> {
  validateTypeSchemas(types);
  const decodeActorKeys = hasActorAssertionMethods(types);
  yield "// deno-lint-ignore-file ban-unused-ignore no-explicit-any no-unused-vars prefer-const verbatim-module-syntax\n";
  yield "// oxlint-disable typescript/no-explicit-any, no-unused-vars, prefer-const\n";
  yield 'import jsonld from "@fedify/vocab-runtime/jsonld";\n';
  yield 'import { getLogger } from "@logtape/logtape";\n';
  yield `import { type Span, SpanStatusCode, type TracerProvider, trace }
    from "@opentelemetry/api";\n`;
  yield `import {\n    ${RUNTIME_IMPORTS}\n} from "@fedify/vocab-runtime";\n`;
  yield `import {\n    ${INTERNAL_RUNTIME_IMPORTS}\n} from "@fedify/vocab-runtime/internal/jsonld-cache";\n`;
  yield `import {\n    ${PORTABLE_DEREFERENCE_IMPORTS}\n} from "@fedify/vocab-runtime/internal/portable-dereference";\n`;
  yield `import {\n    ${RAW_PROPERTY_IMPORTS}\n} from "@fedify/vocab-runtime/internal/raw-property";\n`;
  yield `import {\n    ${SIGNED_REPRESENTATION_IMPORTS}\n} from "@fedify/vocab-runtime/internal/signed-representation";\n`;
  if (decodeActorKeys) {
    yield `import {
      markOmittedAssertionMethod,
      UnsupportedMulticodecError,
    } from "@fedify/vocab-runtime/internal";\n`;
  }
  yield `import {
    isTemporalDuration,
    isTemporalInstant,
    normalizeDateTimeLiteral,
} from "@fedify/vocab-runtime/temporal";\n`;
  if (decodeActorKeys) {
    yield 'const actorKeyDecoding = Symbol("actorKeyDecoding");\n';
  }
  yield `
function canDecodeIri(iri: string): boolean {
  try { parseIri(iri); return true; } catch { return iri.startsWith("at://"); }
}

function decodeIri(iri: string): URL {
  return !URL.canParse(iri) && iri.startsWith("at://")
    ? new URL("at://" + encodeURIComponent(iri.substring(5)))
    : parseIri(iri);
}

function inspectIri(iri: URL): string {
  // Inspecting an object must not throw, even for a URL that cannot be
  // formatted as an IRI, e.g., a malformed portable ID:
  try { return formatIri(iri); } catch { return iri.href; }
}
`;
  yield generatePropertyArrayHelpers();
  yield generateDeepCloneHelpers();
  yield generateRawPropertyHelpers();
  yield `
function isValidLanguageTag(language: string): boolean {
  try {
    new Intl.Locale(normalizeLanguageTag(language));
    return true;
  } catch (error) {
    if (error instanceof RangeError) return false;
    throw error;
  }
}
`;
  if (
    Object.values(types).some((type) =>
      type.properties.some((property) =>
        property.range.includes(FEDIFY_ABSOLUTE_IRI),
      ),
    )
  ) {
    // An absolute IRI may arrive as an IRI node or, when the publisher's
    // context does not coerce the term, as a string or IRI-typed literal.
    // It is never resolved against a base IRI.
    yield `
function getAbsoluteIriValue(value: unknown): string | undefined {
  if (value == null || typeof value !== "object") return undefined;
  const node = value as Record<string, unknown>;
  if (typeof node["@id"] === "string") {
    return node["@id"].startsWith("_:") ? undefined : node["@id"];
  }
  // A language tag can come from a context's default language, so it does
  // not make a literal any less of an IRI:
  if (typeof node["@value"] !== "string") return undefined;
  const type = node["@type"];
  return type == null ||
      type === "http://www.w3.org/2001/XMLSchema#string" ||
      type === "http://www.w3.org/2001/XMLSchema#anyURI"
    ? node["@value"]
    : undefined;
}

function isAbsoluteIriValue(value: unknown): boolean {
  const iri = getAbsoluteIriValue(value);
  return iri != null && canDecodeIri(iri);
}
`;
  }
  // Contexts are activated by the expanded property IRIs of the values to be
  // compacted, and by the contexts that already serialized children carry.
  // They are detected before compaction, because a default context may
  // define a prefix that would otherwise hide a property IRI behind a compact
  // IRI such as `dc:license`.
  const extraContexts = Object.fromEntries(
    Object.values(types).flatMap((type) =>
      type.properties.flatMap((property) =>
        property.extraContext == null
          ? []
          : [[property.uri, property.extraContext]],
      ),
    ),
  );
  if (Object.keys(extraContexts).length > 0) {
    yield `
const extraPropertyContexts: Readonly<Record<string, string>> =
  ${JSON.stringify(extraContexts)};

const extraContextUrls: readonly string[] =
  ${JSON.stringify([...new Set(Object.values(extraContexts))])};

function getExtraContexts(document: unknown): string[] {
  const contexts = new Set<string>();
  const pending: unknown[] = [document];
  while (pending.length > 0) {
    const value = pending.pop();
    if (value == null || typeof value !== "object") continue;
    if (Array.isArray(value)) {
      for (const item of value) pending.push(item);
      continue;
    }
    if ("@value" in value) continue;
    for (const [key, child] of globalThis.Object.entries(value)) {
      if (key === "@context") {
        for (const context of Array.isArray(child) ? child : [child]) {
          if (
            typeof context === "string" && extraContextUrls.includes(context)
          ) {
            contexts.add(context);
          }
        }
        continue;
      }
      if (globalThis.Object.hasOwn(extraPropertyContexts, key)) {
        contexts.add(extraPropertyContexts[key]);
      }
      pending.push(child);
    }
  }
  return [...contexts];
}
`;
  }
  yield "\n\n";
  const portableIriKeys = new Set(["@id", "id"]);
  for (const type of Object.values(types)) {
    for (const property of type.properties) {
      addPortableIriKeys(portableIriKeys, property, types);
    }
  }
  yield "const PORTABLE_IRI_PATTERN = /^ap(?:\\+ef61)?:\\/\\//i;\n";
  yield `const PORTABLE_IRI_KEYS: ReadonlySet<string> = new Set(${JSON.stringify(
    [...portableIriKeys].sort(),
  )});\n\n`;
  const moduleVarNames = new Map<string, string>();
  yield generateContextHelpers();
  const sorted = sortTopologically(types);
  for (const typeUri of sorted) {
    for (const property of types[typeUri].properties) {
      if (property.preprocessors == null) continue;
      for (const pp of property.preprocessors) {
        if (!moduleVarNames.has(pp.module)) {
          const name = `_ppM${moduleVarNames.size}`;
          moduleVarNames.set(pp.module, name);
        }
      }
    }
  }
  for (const [modulePath, varName] of moduleVarNames) {
    yield `import * as ${varName} from ${JSON.stringify(modulePath)};\n`;
  }
  if (moduleVarNames.size > 0) yield "\n";
  for (const typeUri of sorted) {
    for await (const code of generateClass(
      typeUri,
      types,
      moduleVarNames,
      decodeActorKeys,
    )) {
      yield code;
    }
  }
  for (const code of generateEntityTypeHelpers(sorted, types)) yield code;
}
