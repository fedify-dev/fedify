import metadata from "../deno.json" with { type: "json" };
import { generateField, getFieldName } from "./field.ts";
import type {
  PropertyPreprocessorSchema,
  PropertySchema,
  TypeSchema,
} from "./schema.ts";
import { isNonFunctionalProperty } from "./schema.ts";
import {
  areAllScalarTypes,
  emitOverride,
  getAllProperties,
  getDataCheck,
  getDecoder,
  getDecoders,
  getEncoders,
  getSubtypes,
  getTypeNames,
  isCompactableType,
  skipsUnparsable,
} from "./type.ts";

function* generatePreprocessorBlock(
  property: { preprocessors?: PropertyPreprocessorSchema[] },
  rangeTypeName: string,
  variable: string,
  baseUrlExpr: string,
  moduleVarNames: ReadonlyMap<string, string>,
): Iterable<string> {
  if (property.preprocessors == null || property.preprocessors.length === 0) {
    return;
  }
  yield `
      {
        let _handled: ${rangeTypeName} | undefined;
      `;
  for (const pp of property.preprocessors) {
    const varName = moduleVarNames.get(pp.module);
    if (varName == null) {
      throw new Error(
        `Preprocessor module "${pp.module}" is not registered ` +
          `in the generated imports. Ensure all preprocessor ` +
          `modules used in property schemas are available.`,
      );
    }
    yield `
        if (_handled === undefined) {
          const _result = await ${varName}[${JSON.stringify(pp.function)}](v, {
            documentLoader: options.documentLoader,
            contextLoader: options.contextLoader,
            tracerProvider: options.tracerProvider,
            verifyPortableObject: options.verifyPortableObject,
            baseUrl: ${baseUrlExpr},
          });
          if (_result instanceof Error) throw _result;
          if (_result !== undefined) {
            _handled = _result as ${rangeTypeName};
          }
        }
      `;
  }
  yield `
        if (_handled !== undefined) {
          ${variable}.push(_handled);
          continue;
        }
      }
      `;
}

const multikeyUri = "https://w3id.org/security#Multikey";
const standardActorUris = new Set(
  ["Application", "Group", "Organization", "Person", "Service"].map(
    (name) => "https://www.w3.org/ns/activitystreams#" + name,
  ),
);

export function isActorAssertionMethod(
  typeUri: string,
  property: PropertySchema,
) {
  return standardActorUris.has(typeUri) &&
    property.uri === "https://w3id.org/security#assertionMethod" &&
    property.range.length === 1 && property.range[0] === multikeyUri;
}

function isMultibasePublicKey(property: PropertySchema) {
  return property.uri === "https://w3id.org/security#publicKeyMultibase" &&
    property.range.length === 1 && property.range[0] === "fedify:multibaseKey";
}

export function hasActorAssertionMethods(types: Record<string, TypeSchema>) {
  return types[multikeyUri]?.properties.some(isMultibasePublicKey) === true &&
    Object.entries(types).some(([uri, type]) =>
      type.properties.some((property) => isActorAssertionMethod(uri, property))
    );
}

export async function* generateEncoder(
  typeUri: string,
  types: Record<string, TypeSchema>,
): AsyncIterable<string> {
  const type = types[typeUri];
  yield `
  /**
   * Converts this object to a JSON-LD structure.
   * @param options The options to use.
   *                - \`format\`: The format of the output: \`compact\` or
                      \`expand\`.
   *                - \`contextLoader\`: The loader for remote JSON-LD contexts.
   *                - \`context\`: The JSON-LD context to use.  Not applicable
                      when \`format\` is set to \`'expand'\`.
   * @returns The JSON-LD representation of this object.
   */
  ${emitOverride(typeUri, types)} async toJsonLd(options: {
    format?: "compact" | "expand",
    contextLoader?: DocumentLoader,
    context?: string | Record<string, string> | (string | Record<string, string>)[],
  } = {}): Promise<unknown> {
    if (options.format == null && this._cachedJsonLd != null) {
      return this._cachedJsonLd;
    }
    if (options.format !== "compact" && options.context != null) {
      throw new TypeError(
        "The context option can only be used when the format option is set " +
        "to 'compact'."
      );
    }
    options = {
      ...options,
      contextLoader: options.contextLoader ?? getDocumentLoader(),
    };
    // Joins the enclosing frame's signed-value scope, or starts one when this
    // frame is the outermost.  Only the owning frame puts retained signed
    // child documents back in place of their placeholders.
    const signedValues = enterSignedValueScope(options);
  `;
  if (isCompactableType(typeUri, types)) {
    yield `
    if (options.format == null && this.isCompactable()) {
      const fromSuperclass = "_fromSuperclass" in options &&
        options._fromSuperclass === true;
      options = { ...options };
      if ("_fromSuperclass" in options) delete options._fromSuperclass;
    `;
    if (type.extends == null) {
      yield "const result: Record<string, unknown> = {};";
    } else {
      yield `
      const result = await super.toJsonLd({
        ...options,
        format: undefined,
        context: undefined,
        // @ts-ignore: an internal option
        _fromSuperclass: true,
      }) as Record<string, unknown>;
      `;
      const selfProperties = type.properties.map((p) => p.uri);
      for (const property of getAllProperties(typeUri, types, true)) {
        if (!selfProperties.includes(property.uri)) continue;
        yield `delete result[${JSON.stringify(property.compactName)}];`;
      }
    }
    yield `
      // deno-lint-ignore no-unused-vars
      let compactItems: unknown[];
    `;
    for (const property of type.properties) {
      yield `
      compactItems = [];
      for (const v of this.${await getFieldName(property.uri)}) {
        const item = (
      `;
      if (!areAllScalarTypes(property.range, types)) {
        yield "retainedSignedValueRef(v, signedValues.scope) ?? (";
        yield "v instanceof URL ? formatIri(v) : ";
      }
      const encoders = getEncoders(
        property.range,
        types,
        "v",
        "options",
        true,
      );
      for (const code of encoders) yield code;
      if (!areAllScalarTypes(property.range, types)) yield ")";
      yield `
        );
        compactItems.push(item);
      }
      if (compactItems.length > 0) {
      `;
      if (
        property.functional ||
        (isNonFunctionalProperty(property) && property.container !== "list")
      ) {
        yield `
        result[${JSON.stringify(property.compactName)}]
          = compactItems.length > 1
          ? compactItems
          : compactItems[0];
        `;
        if (property.functional && property.redundantProperties != null) {
          for (const prop of property.redundantProperties) {
            yield `
            result[${JSON.stringify(prop.compactName)}]
              = compactItems.length > 1
              ? compactItems
              : compactItems[0];
            `;
          }
        }
      } else {
        yield `
        result[${JSON.stringify(property.compactName)}] = compactItems;
        `;
      }
      yield `
      }
      `;
    }
    const nodeTerms = new Set<string>();
    for (const property of getAllProperties(typeUri, types)) {
      if (!property.range.some((range) => range in types)) continue;
      if (property.compactName != null) nodeTerms.add(property.compactName);
      if (property.functional && property.redundantProperties != null) {
        for (const redundant of property.redundantProperties) {
          if (redundant.compactName != null) {
            nodeTerms.add(redundant.compactName);
          }
        }
      }
    }
    yield `
      ${
      type.typeless
        ? ""
        : `result["type"] = ${JSON.stringify(type.compactName ?? type.uri)};`
    }
      if (this.id != null) result["id"] = formatIri(this.id);
      result["@context"] = ${JSON.stringify(type.defaultContext)};
      if (fromSuperclass) return result;
      const isolated = await isolateJsonLdContexts(
        result,
        ${JSON.stringify([...nodeTerms])},
        options.contextLoader,
      );
      return signedValues.owner
        ? resolveSignedValues(isolated, signedValues.scope)
        : isolated;
    }
    `;
  }
  yield `
    // deno-lint-ignore no-unused-vars prefer-const
    let array: unknown[];
  `;
  if (type.extends == null) {
    yield "const values: Record<string, unknown[] | string> = {};";
  } else {
    yield `
    const baseValues = await super.toJsonLd({
      ...options,
      format: "expand",
      context: undefined,
    }) as unknown[];
    const values = baseValues[0] as Record<
      string,
      unknown[] | { "@list": unknown[] } | string
    >;
    `;
  }
  for (const property of type.properties) {
    yield `
    array = [];
    for (const v of this.${await getFieldName(property.uri)}) {
      let element = (
    `;
    if (!areAllScalarTypes(property.range, types)) {
      yield "retainedSignedValueRef(v, signedValues.scope) ?? (";
      yield 'v instanceof URL ? { "@id": formatIri(v) } : ';
    }
    for (const code of getEncoders(property.range, types, "v", "options")) {
      yield code;
    }
    if (!areAllScalarTypes(property.range, types)) yield ")";
    yield `
      );
      if (Array.isArray(element)) {
        if (element.length < 1) continue;
        if (element.length == 1) element = element[0];
      }
      if (typeof element === "undefined") continue;
    `;
    if (isNonFunctionalProperty(property) && property.container === "graph") {
      yield `array.push({ "@graph": element });`;
    } else {
      yield `array.push(element);`;
    }
    yield `;
    }
    if (array.length > 0) {
      const propValue = (
    `;
    if (isNonFunctionalProperty(property) && property.container === "list") {
      yield `{ "@list": array }`;
    } else {
      yield `array`;
    }
    yield `
      );
      values[${JSON.stringify(property.uri)}] = propValue;
    `;
    if (property.functional && property.redundantProperties != null) {
      for (const prop of property.redundantProperties) {
        yield `
        values[${JSON.stringify(prop.uri)}] = propValue;
        `;
      }
    }
    yield `
    }
    `;
  }
  yield `
    ${type.typeless ? "" : `values["@type"] = [${JSON.stringify(type.uri)}];`}
    if (this.id != null) values["@id"] = formatIri(this.id);
    if (options.format === "expand") {
      return await jsonld.expand(
        values,
        {
          documentLoader: options.contextLoader,
          keepFreeFloatingNodes: true,
        },
      );
    }
    let docContext: Parameters<typeof jsonld.compact>[1] = options.context ??
      ${JSON.stringify(type.defaultContext)};
    let compacted = await jsonld.compact(
      values,
      docContext,
      { documentLoader: options.contextLoader },
    );
  `;
  if (
    Object.values(types).some((t) =>
      t.properties.some((p) => p.extraContext != null)
    )
  ) {
    yield `
    if (options.context == null) {
      const currentContexts = Array.isArray(docContext) ? docContext : [docContext];
      const additionalContexts = getExtraContexts(compacted).filter(
        context => !currentContexts.includes(context)
      );
      if (additionalContexts.length > 0) {
        docContext = [...currentContexts, ...additionalContexts];
        compacted = await jsonld.compact(values, docContext, {
          documentLoader: options.contextLoader,
        });
      }
    }
    `;
  }
  yield `
    if (docContext != null) {
      // Embed context
  `;
  const supertypes: string[] = [];
  for (
    let uri: string | undefined = typeUri;
    uri != null;
    uri = types[uri].extends
  ) {
    supertypes.push(uri);
  }
  for (const supertype of supertypes) {
    for (const property of types[supertype].properties) {
      if (property.embedContext == null) continue;
      const compactName = property.embedContext.compactName;
      yield `
      if (${JSON.stringify(compactName)} in compacted &&
          compacted.${compactName} != null) {
        if (Array.isArray(compacted.${compactName})) {
          for (const element of compacted.${compactName}) {
            element["@context"] = docContext;
          }
        } else {
         compacted.${compactName}["@context"] = docContext;
        }
      }
      `;
    }
  }
  yield `
    }
    return signedValues.owner
      ? resolveSignedValues(compacted, signedValues.scope)
      : compacted;
  }

  protected ${emitOverride(typeUri, types)} isCompactable(): boolean {
`;
  for (const property of type.properties) {
    if (
      property.extraContext != null ||
      !property.range.every((r) => isCompactableType(r, types))
    ) {
      yield `
      if (
        this.${await getFieldName(property.uri)} != null &&
        this.${await getFieldName(property.uri)}.length > 0
      ) return false;
      `;
    }
  }
  yield `
    return ${type.extends == null ? "true" : "super.isCompactable()"};
  }
  `;
}

export async function* generateDecoder(
  typeUri: string,
  types: Record<string, TypeSchema>,
  moduleVarNames: ReadonlyMap<string, string>,
  decodeActorKeys: boolean,
): AsyncIterable<string> {
  const type = types[typeUri];
  const decodeMultikey = decodeActorKeys && typeUri === multikeyUri;
  yield `
  /**
   * Converts a JSON-LD structure to an object of this type.
   * @param json The JSON-LD structure to convert.
   * @param options The options to use.
   *                - \`documentLoader\`: The loader for remote JSON-LD documents.
   *                - \`contextLoader\`: The loader for remote JSON-LD contexts.
   *                - \`tracerProvider\`: The OpenTelemetry tracer provider to use.
   *                  If omitted, the global tracer provider is used.
   *                - \`verifyPortableObject\`: The default FEP-ef61 portable
   *                  object verifier for the property accessors of the
   *                  returned object and the objects obtained from it.  It
   *                  does not verify the given \`json\` itself.
   * @returns The object of this type.
   * @throws {TypeError} If the given \`json\` is invalid.
   */
  static ${emitOverride(typeUri, types)} async fromJsonLd(
    json: unknown,
    options: {
      documentLoader?: DocumentLoader,
      contextLoader?: DocumentLoader,
      tracerProvider?: TracerProvider,
      verifyPortableObject?: PortableObjectVerifier,
      baseUrl?: URL,
    } = {},
  ): Promise<${type.name}> {
    const tracerProvider = options.tracerProvider ?? trace.getTracerProvider();
    const tracer = tracerProvider.getTracer(
      ${JSON.stringify(metadata.name)},
      ${JSON.stringify(metadata.version)},
    );
    return await tracer.startActiveSpan(
      "activitypub.parse_object",
      async (span) => {
        try {
          const object = await this.__fromJsonLd__${type.name}__(
            json, span, options);
          if (object.id != null) {
            span.setAttribute("activitypub.object.id", object.id.href);
          }
          return object;
        } catch (error) {
          span.setStatus({
            code: SpanStatusCode.ERROR,
            message: String(error),
          });
          throw error;
        } finally {
          span.end();
        }
      },
    );
  }

  protected static async __fromJsonLd__${type.name}__(
    json: unknown,
    span: Span,
    options: {
      documentLoader?: DocumentLoader,
      contextLoader?: DocumentLoader,
      tracerProvider?: TracerProvider,
      verifyPortableObject?: PortableObjectVerifier,
      baseUrl?: URL,
    } = {},
  ): Promise<${type.name}> {`;
  if (decodeMultikey) {
    yield `
    // Only a direct inline actor key may omit unsupported key material.
    // Consume the option before passing any options to nested decoders.
    const { [actorKeyDecoding]: actorKey, ...remainingOptions } = options as
      typeof options & { [actorKeyDecoding]?: { unsupported: boolean } };
    options = remainingOptions;`;
  }
  yield `
    if (typeof json === "undefined") {
      throw new TypeError("Invalid JSON-LD: undefined.");
    }
    else if (json === null) throw new TypeError("Invalid JSON-LD: null.");
    options = {
      ...options,
      documentLoader: options.documentLoader ?? getDocumentLoader(),
      contextLoader: options.contextLoader ?? getDocumentLoader(),
      tracerProvider: options.tracerProvider ?? trace.getTracerProvider(),
    };
    // deno-lint-ignore no-explicit-any
    let values: Record<string, any[]> & { "@id"?: string };
    let expanded: unknown[];
    if (
      "_fromSubclass" in options &&
      options._fromSubclass &&
      typeof json === "object" &&
      !Array.isArray(json)
    ) {
      values =
        // deno-lint-ignore no-explicit-any
        json as (Record<string, any[]> & { "@id"?: string });
      expanded = [values];
    } else if (globalThis.Object.keys(json).length == 0) {
      values = {};
      expanded = [values];
    } else {
      expanded = await jsonld.expand(json, {
        documentLoader: options.contextLoader,
        keepFreeFloatingNodes: true,
      });
      values =
        // deno-lint-ignore no-explicit-any
        (expanded[0] ?? {}) as (Record<string, any[]> & { "@id"?: string });
    }
    const id = parseJsonLdId(values["@id"], options.baseUrl);
    if (id != null && options.baseUrl == null) {
      options = { ...options, baseUrl: id };
    }
  `;
  const subtypes = getSubtypes(typeUri, types, true);
  yield `
  if ("@type" in values) {
    span.setAttribute("activitypub.object.type", values["@type"]);
  }
  if ("@type" in values &&
      !values["@type"].every(t => t.startsWith("_:"))) {
  `;
  for (const subtypeUri of subtypes) {
    yield `
    if (values["@type"].includes(${JSON.stringify(subtypeUri)})) {
      return await ${types[subtypeUri].name}.fromJsonLd(json, options);
    }
    `;
  }
  yield `
    if (!values["@type"].includes(${JSON.stringify(typeUri)})) {
      throw new TypeError("Invalid type: " + values["@type"]);
    }
  }
  `;
  yield `
    let cacheJsonLd = !("_fromSubclass" in options) || !options._fromSubclass
      ? normalizeJsonLdIris(
        expanded,
        PORTABLE_IRI_KEYS,
        PORTABLE_IRI_PATTERN,
      )
      : undefined;
    if (cacheJsonLd != null && cacheJsonLd !== expanded) {
      cacheJsonLd = structuredClone(cacheJsonLd);
    }
  `;
  if (type.extends == null) {
    yield `
    const instance = new this(
      {
        id
      },
      options,
    );
    `;
  } else {
    yield `
    const superValues = structuredClone(values);
    delete superValues["@type"];
    const instance = await super.fromJsonLd(superValues, {
      ...options,
      // @ts-ignore: an internal option
      _fromSubclass: true,
    });
    if (!(instance instanceof ${type.name})) {
      throw new TypeError("Unexpected type: " + instance.constructor.name);
    }
    `;
  }
  yield `
    let shouldCacheJsonLd = instance._shouldCacheJsonLd;
  `;
  for (const property of type.properties) {
    const decodeAssertionMethod = decodeActorKeys &&
      isActorAssertionMethod(typeUri, property);
    const decodeKeyMaterial = decodeMultikey && isMultibasePublicKey(property);
    const variable = await getFieldName(property.uri, "");
    yield await generateField(property, types, "const ");
    const arrayVariable = `${variable}__array`;
    const propertyValues = property.uri === "https://w3id.org/fep/ef61/gateways"
      ? "getPortableActorGateways(values) as typeof values[string]"
      : `values[${JSON.stringify(property.uri)}]`;
    yield `
    let ${arrayVariable} = ${propertyValues};
    `;
    if (property.functional && property.redundantProperties != null) {
      for (const prop of property.redundantProperties) {
        yield `
        if (${arrayVariable} == null || ${arrayVariable}.length < 1) {
          ${arrayVariable} = values[${JSON.stringify(prop.uri)}];
        }
        `;
      }
    }
    let itemsExpression =
      `${arrayVariable}.length === 1 && "@list" in ${arrayVariable}[0]
        ? ${arrayVariable}[0]["@list"]
        : ${arrayVariable}`;
    if (
      isNonFunctionalProperty(property) && property.container === "graph"
    ) {
      itemsExpression = `(${itemsExpression}).flatMap((item: unknown) =>
          item != null && typeof item === "object" && "@graph" in item &&
            Array.isArray((item as { "@graph": unknown })["@graph"])
            ? (item as { "@graph": unknown[] })["@graph"]
            : [item]
        )`;
    }
    yield `
    for (
      const v of ${arrayVariable} == null
        ? []
        : ${itemsExpression}
    ) {
      if (v == null) continue;
    `;
    const propertyBaseUrl = "options.baseUrl";
    yield* generatePreprocessorBlock(
      property,
      getTypeNames(property.range, types),
      variable,
      propertyBaseUrl,
      moduleVarNames,
    );
    if (!areAllScalarTypes(property.range, types)) {
      yield `
      if (typeof v === "object" && "@id" in v && !("@type" in v)
          && globalThis.Object.keys(v).length === 1) {
        if (v["@id"].startsWith("_:")) continue;
        ${variable}.push(parseIri(v["@id"], ${propertyBaseUrl}));
        continue;
      }
      `;
    }
    if (decodeAssertionMethod) {
      yield `
      const actorKey = { unsupported: false };
      const keyOptions = { ...options, [actorKeyDecoding]: actorKey };`;
    }
    yield decodeKeyMaterial
      ? `
      let decoded: CryptoKey;
      try {
        decoded =
    `
      : `
      const decoded =
    `;
    const lenient = property.range.length == 1 &&
      skipsUnparsable(property.range[0]);
    if (property.range.length == 1) {
      if (lenient) {
        yield getDataCheck(property.range[0], types, "v");
        yield " ? ";
      }
      yield getDecoder(
        property.range[0],
        types,
        "v",
        decodeAssertionMethod ? "keyOptions" : "options",
        propertyBaseUrl,
      );
      if (lenient) yield " : undefined";
    } else {
      const decoders = getDecoders(
        property.range,
        types,
        "v",
        "options",
        propertyBaseUrl,
      );
      for (const code of decoders) yield code;
    }
    yield `
      ;
    `;
    if (decodeKeyMaterial) {
      yield `
      } catch (error) {
        if (actorKey == null || !(error instanceof UnsupportedMulticodecError)) {
          throw error;
        }
        actorKey.unsupported = true;
        continue;
      }`;
    }
    if (decodeAssertionMethod) {
      yield `
      if (actorKey.unsupported) {
        markOmittedAssertionMethod(instance);
        continue;
      }`;
    }
    yield `
      if (typeof decoded === "undefined") {
        shouldCacheJsonLd = false;
        continue;
      }
    `;
    yield `
      if (!this._shouldCacheDecodedJsonLd(decoded)) {
        shouldCacheJsonLd = false;
      }
      ${variable}.push(decoded);
    `;
    yield `
    }
    instance.${await getFieldName(property.uri)} = ${variable};
    `;
  }
  yield `
    instance._shouldCacheJsonLd = shouldCacheJsonLd;
    if (
      shouldCacheJsonLd &&
      (!("_fromSubclass" in options) || !options._fromSubclass)
    ) {
      try {
        if (cacheJsonLd != null && cacheJsonLd !== expanded) {
          const compactArray = Array.isArray(json) && json.length === 1;
          const jsonLd = compactArray ? json[0] : json;
          const normalized = cacheJsonLd;
          const cachedJsonLd = await compactJsonLdCache(
            normalized,
            jsonLd,
            options.contextLoader,
          );
          instance._cachedJsonLd = compactArray ? [cachedJsonLd] : cachedJsonLd;
        } else {
          instance._cachedJsonLd = structuredClone(json);
        }
      } catch {
        getLogger(["fedify", "vocab"]).warn(
          "Failed to cache JSON-LD: {json}",
          { json },
        );
      }
    }
    return instance;
  }
  `;
}
