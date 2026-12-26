import { mockDocumentLoader, test } from "@fedify/fixture";
import { Create, Note } from "@fedify/vocab";
import { deepStrictEqual, ok, strictEqual } from "node:assert/strict";
import { KvKeyCache } from "../federation/keycache.ts";
import { MemoryKvStore } from "../federation/kv.ts";
import {
  createPolicyTestDocumentLoader,
  generatePolicyTestKeys,
  type PolicyTestKey,
} from "../testing/policy-keys.ts";
import {
  signRequest,
  verifyRequest,
  verifyRequestDetailed,
  type VerifyRequestDetailedResult,
} from "./http.ts";
import { signJsonLd, verifyJsonLd, verifySignature } from "./ld.ts";
import { describeKeyAlgorithm, type SignaturePolicy } from "./policy.ts";
import { signObject, verifyObject, verifyProof } from "./proof.ts";
import {
  type InboxVerificationAttempt,
  verificationObservation,
} from "./verification.ts";

const keys = await generatePolicyTestKeys();
const allKeys = Object.values(keys);
const rsaSha256 = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" } as const;
const rsaFloor3072 = { ...rsaSha256, minModulusLength: 3072 } as const;

type Spec = "draft-cavage-http-signatures-12" | "rfc9421";
const specs: readonly Spec[] = ["draft-cavage-http-signatures-12", "rfc9421"];

function schemePolicy(
  spec: Spec,
  verify:
    | false
    | { allow: readonly (typeof rsaSha256 | { name: "Ed25519" })[] },
): SignaturePolicy {
  return spec === "rfc9421"
    ? { httpMessageSignatures: { verify } }
    : {
        httpSignatures: {
          verify:
            verify === false
              ? false
              : {
                  allow: verify.allow.filter(
                    (a): a is typeof rsaSha256 => a.name !== "Ed25519",
                  ),
                },
        },
      };
}

async function signTestRequest(
  key: PolicyTestKey,
  spec: Spec,
): Promise<Request> {
  return await signRequest(
    new Request("https://example.com/inbox", {
      method: "POST",
      body: "Test activity",
    }),
    key.privateKey,
    key.keyId,
    { spec },
  );
}

function policyViolation(result: VerifyRequestDetailedResult): string | null {
  if (result.verified || result.reason.type !== "policy-rejected") return null;
  return result.reason.violation;
}

/** The modulus lengths of the keys that the checks of attempts tried. */
function triedModulusLengths(
  attempts: readonly InboxVerificationAttempt[],
): (number | undefined)[] {
  return attempts.flatMap((attempt) =>
    attempt.checks.flatMap((check) =>
      check.triedKeys.map(
        (key) => describeKeyAlgorithm(key.publicKey).modulusLength,
      ),
    ),
  );
}

for (const spec of specs) {
  test(`verifyRequestDetailed() [${spec}] applies the RSA modulus floor`, async () => {
    const documentLoader = createPolicyTestDocumentLoader(
      allKeys,
      mockDocumentLoader,
    );
    const signaturePolicy = schemePolicy(spec, { allow: [rsaFloor3072] });
    const options = {
      documentLoader,
      contextLoader: mockDocumentLoader,
      signaturePolicy,
    };
    const small = await verifyRequestDetailed(
      await signTestRequest(keys.rsa2048, spec),
      options,
    );
    strictEqual(policyViolation(small), "key-too-small");
    ok(!small.verified && small.reason.type === "policy-rejected");
    strictEqual(
      !small.verified && "keyId" in small.reason
        ? small.reason.keyId?.href
        : null,
      keys.rsa2048.keyId.href,
    );
    for (const key of [keys.rsa3072, keys.rsa4096]) {
      const result = await verifyRequestDetailed(
        await signTestRequest(key, spec),
        options,
      );
      ok(result.verified, key.keyId.href);
    }
    // Without the policy, a 2048-bit key is still accepted:
    ok(
      await verifyRequest(await signTestRequest(keys.rsa2048, spec), {
        documentLoader,
        contextLoader: mockDocumentLoader,
      }),
    );
  });

  test(`verifyRequestDetailed() [${spec}] rejects a disabled scheme without fetching keys`, async () => {
    const documentLoader = createPolicyTestDocumentLoader(
      allKeys,
      mockDocumentLoader,
    );
    const attempts: InboxVerificationAttempt[] = [];
    const result = await verifyRequestDetailed(
      await signTestRequest(keys.rsa4096, spec),
      {
        documentLoader,
        contextLoader: mockDocumentLoader,
        signaturePolicy: schemePolicy(spec, false),
        [verificationObservation]: { attempts },
      },
    );
    strictEqual(policyViolation(result), "scheme-disabled");
    strictEqual(
      !result.verified && "keyId" in result.reason
        ? result.reason.keyId?.href
        : null,
      keys.rsa4096.keyId.href,
    );
    deepStrictEqual(documentLoader.loaded, []);
    strictEqual(attempts.length, 1);
    strictEqual(attempts[0].status, "rejected");
    deepStrictEqual(
      attempts[0].status === "rejected" ? attempts[0].reason : null,
      { type: "policy-rejected", violation: "scheme-disabled" },
    );
    // Disabling the other scheme does not affect this one:
    const other: Spec =
      spec === "rfc9421" ? "draft-cavage-http-signatures-12" : "rfc9421";
    ok(
      await verifyRequest(await signTestRequest(keys.rsa4096, spec), {
        documentLoader,
        contextLoader: mockDocumentLoader,
        signaturePolicy: schemePolicy(other, false),
      }),
    );
  });

  test(`verifyRequestDetailed() [${spec}] refetches a cached key the policy rejects`, async () => {
    const kv = new MemoryKvStore();
    const keyCache = new KvKeyCache(kv, ["pk"]);
    const documentLoader = createPolicyTestDocumentLoader(
      allKeys,
      mockDocumentLoader,
    );
    // Cache the 2048-bit key of the actor:
    ok(
      await verifyRequest(await signTestRequest(keys.rsa2048, spec), {
        documentLoader,
        contextLoader: mockDocumentLoader,
        keyCache,
      }),
    );
    // The actor then rotates to a 4096-bit key under the same key ID:
    documentLoader.rotate(keys.rsa2048, keys.rsa4096.publicKey);
    const loadedBefore = documentLoader.loaded.length;
    const request = await signRequest(
      new Request("https://example.com/inbox", {
        method: "POST",
        body: "Test activity",
      }),
      keys.rsa4096.privateKey,
      keys.rsa2048.keyId,
      { spec },
    );
    const attempts: InboxVerificationAttempt[] = [];
    const result = await verifyRequestDetailed(request, {
      documentLoader,
      contextLoader: mockDocumentLoader,
      keyCache,
      signaturePolicy: schemePolicy(spec, { allow: [rsaFloor3072] }),
      [verificationObservation]: { attempts },
    });
    ok(result.verified);
    ok(documentLoader.loaded.length > loadedBefore);
    // Both the stale cached key and its replacement are tried, in order:
    deepStrictEqual(triedModulusLengths(attempts), [2048, 4096]);
  });

  test(`verifyRequestDetailed() [${spec}] does not refetch a cached key the policy rejects if it made the signature`, async () => {
    const kv = new MemoryKvStore();
    const keyCache = new KvKeyCache(kv, ["pk"]);
    const documentLoader = createPolicyTestDocumentLoader(
      allKeys,
      mockDocumentLoader,
    );
    const options = {
      documentLoader,
      contextLoader: mockDocumentLoader,
      keyCache,
      signaturePolicy: schemePolicy(spec, { allow: [rsaFloor3072] }),
    };
    // The first request fetches and caches the 2048-bit key, which is
    // rejected without being tried:
    const firstAttempts: InboxVerificationAttempt[] = [];
    const first = await verifyRequestDetailed(
      await signTestRequest(keys.rsa2048, spec),
      { ...options, [verificationObservation]: { attempts: firstAttempts } },
    );
    strictEqual(policyViolation(first), "key-too-small");
    deepStrictEqual(triedModulusLengths(firstAttempts), []);
    const loadedBefore = documentLoader.loaded.length;
    ok(loadedBefore > 0);
    // The actor keeps signing with the same key, so the later requests are
    // rejected without fetching the key again, once the cached key is tried:
    for (let i = 0; i < 3; i++) {
      const attempts: InboxVerificationAttempt[] = [];
      const result = await verifyRequestDetailed(
        await signTestRequest(keys.rsa2048, spec),
        { ...options, [verificationObservation]: { attempts } },
      );
      strictEqual(policyViolation(result), "key-too-small");
      deepStrictEqual(triedModulusLengths(attempts), [2048]);
    }
    strictEqual(documentLoader.loaded.length, loadedBefore);
  });
}

test("verifyRequestDetailed() [rfc9421] refetches a cached key the policy rejects only if the signature does not match it", async (t) => {
  const keyCache = new KvKeyCache(new MemoryKvStore(), ["pk"]);
  const documentLoader = createPolicyTestDocumentLoader(
    allKeys,
    mockDocumentLoader,
  );
  const options = {
    documentLoader,
    contextLoader: mockDocumentLoader,
    keyCache,
    signaturePolicy: schemePolicy("rfc9421", { allow: [rsaFloor3072] }),
  };
  // The first request fetches and caches the 2048-bit key:
  strictEqual(
    policyViolation(
      await verifyRequestDetailed(
        await signTestRequest(keys.rsa2048, "rfc9421"),
        options,
      ),
    ),
    "key-too-small",
  );
  const loadedBefore = documentLoader.loaded.length;
  ok(loadedBefore > 0);
  /** Signs a request, and then alters its Signature-Input header. */
  const alter = async (
    replace: (input: string) => string,
  ): Promise<Request> => {
    const signed = await signTestRequest(keys.rsa2048, "rfc9421");
    const headers = new Headers(signed.headers);
    const input = headers.get("Signature-Input")!;
    const altered = replace(input);
    ok(altered !== input);
    headers.set("Signature-Input", altered);
    return new Request(signed, { headers });
  };
  // Neither a signature with an unsupported algorithm nor one whose
  // signature base cannot be built could have been made with a fresher copy
  // of the key, so the key is not looked up again:
  const cases: [string, (input: string) => string][] = [
    [
      "unsupported algorithm",
      (input) =>
        input.replace('alg="rsa-v1_5-sha256"', 'alg="unsupported-alg"'),
    ],
    [
      "unbuildable signature base",
      (input) => input.replace(/\)/, ' "x-missing-header")'),
    ],
  ];
  for (const [name, replace] of cases) {
    await t.step(name, async () => {
      const request = await alter(replace);
      const result = await verifyRequestDetailed(request, options);
      ok(!result.verified);
      strictEqual(documentLoader.loaded.length, loadedBefore);
    });
  }
});

test("verifyRequestDetailed() checks the key, not the declared algorithm", async (t) => {
  const documentLoader = createPolicyTestDocumentLoader(
    allKeys,
    mockDocumentLoader,
  );
  await t.step("draft-cavage", async () => {
    const signed = await signTestRequest(
      keys.rsa2048,
      "draft-cavage-http-signatures-12",
    );
    // The algorithm parameter is not covered by a draft-cavage signature:
    const headers = new Headers(signed.headers);
    headers.set(
      "Signature",
      headers
        .get("Signature")!
        .replace('algorithm="rsa-sha256"', 'algorithm="hs2019"'),
    );
    const request = new Request(signed, { headers });
    const options = { documentLoader, contextLoader: mockDocumentLoader };
    ok(await verifyRequest(request.clone() as Request, options));
    const result = await verifyRequestDetailed(request, {
      ...options,
      signaturePolicy: {
        httpSignatures: { verify: { allow: [rsaFloor3072] } },
      },
    });
    strictEqual(policyViolation(result), "key-too-small");
  });
  await t.step("rfc9421", async () => {
    // A signature declaring Ed25519 is checked against its RSA key:
    const signed = await signTestRequest(keys.rsa4096, "rfc9421");
    const headers = new Headers(signed.headers);
    headers.set(
      "Signature-Input",
      headers
        .get("Signature-Input")!
        .replace('alg="rsa-v1_5-sha256"', 'alg="ed25519"'),
    );
    const result = await verifyRequestDetailed(
      new Request(signed, { headers }),
      {
        documentLoader,
        contextLoader: mockDocumentLoader,
        signaturePolicy: {
          httpMessageSignatures: { verify: { allow: [{ name: "Ed25519" }] } },
        },
      },
    );
    strictEqual(policyViolation(result), "algorithm-not-allowed");
  });
});

test("verifyRequestDetailed() [rfc9421] accepts an allowed signature among rejected ones", async () => {
  const documentLoader = createPolicyTestDocumentLoader(
    allKeys,
    mockDocumentLoader,
  );
  const request = new Request("https://example.com/inbox", {
    method: "POST",
    body: "Test activity",
  });
  const twice = await signRequest(
    await signRequest(request, keys.rsa2048.privateKey, keys.rsa2048.keyId, {
      spec: "rfc9421",
      rfc9421: { label: "small" },
    }),
    keys.rsa4096.privateKey,
    keys.rsa4096.keyId,
    { spec: "rfc9421", rfc9421: { label: "large" } },
  );
  const signaturePolicy: SignaturePolicy = {
    httpMessageSignatures: { verify: { allow: [rsaFloor3072] } },
  };
  const result = await verifyRequestDetailed(twice.clone() as Request, {
    documentLoader,
    contextLoader: mockDocumentLoader,
    signaturePolicy,
  });
  ok(result.verified);
  strictEqual(result.signatureLabel, "large");
  // A rejected signature counts toward maxSignatures:
  const capped = await verifyRequestDetailed(twice, {
    documentLoader,
    contextLoader: mockDocumentLoader,
    signaturePolicy,
    maxSignatures: 1,
  });
  strictEqual(policyViolation(capped), "key-too-small");
});

async function createSignedActivity(key: PolicyTestKey): Promise<unknown> {
  const activity = new Create({
    id: new URL(`${key.actorId.href}/activities/1`),
    actor: key.actorId,
    object: new Note({ content: "Hello" }),
  });
  const jsonLd = await activity.toJsonLd({ contextLoader: mockDocumentLoader });
  return await signJsonLd(jsonLd, key.privateKey, key.keyId, {
    contextLoader: mockDocumentLoader,
  });
}

test("verifyJsonLd() applies the signature policy", async (t) => {
  const documentLoader = createPolicyTestDocumentLoader(
    allKeys,
    mockDocumentLoader,
  );
  const options = { documentLoader, contextLoader: mockDocumentLoader };
  const small = await createSignedActivity(keys.rsa2048);
  const large = await createSignedActivity(keys.rsa4096);
  const floor: SignaturePolicy = {
    linkedDataSignatures: {
      verify: {
        allow: [{ signatureType: "RsaSignature2017", algorithm: rsaFloor3072 }],
      },
    },
  };

  await t.step("without a policy", async () => {
    ok(await verifyJsonLd(small, options));
  });

  await t.step("with an RSA modulus floor", async () => {
    ok(!(await verifyJsonLd(small, { ...options, signaturePolicy: floor })));
    ok(await verifyJsonLd(large, { ...options, signaturePolicy: floor }));
    const attempts: InboxVerificationAttempt[] = [];
    await verifyJsonLd(small, {
      ...options,
      signaturePolicy: floor,
      [verificationObservation]: { attempts },
    });
    const check = attempts[0]?.checks[0];
    deepStrictEqual(check?.status === "rejected" ? check.reason : null, {
      type: "policy-rejected",
      violation: "key-too-small",
    });
  });

  await t.step("with a cached key that the policy rejects", async () => {
    const loader = createPolicyTestDocumentLoader(allKeys, mockDocumentLoader);
    const cachedOptions = {
      documentLoader: loader,
      contextLoader: mockDocumentLoader,
      keyCache: new KvKeyCache(new MemoryKvStore(), ["pk"]),
      signaturePolicy: floor,
    };
    // The first document fetches and caches the 2048-bit key, which is
    // rejected without being tried:
    const firstAttempts: InboxVerificationAttempt[] = [];
    ok(
      !(await verifyJsonLd(small, {
        ...cachedOptions,
        [verificationObservation]: { attempts: firstAttempts },
      })),
    );
    deepStrictEqual(triedModulusLengths(firstAttempts), []);
    const loadedBefore = loader.loaded.length;
    ok(loadedBefore > 0);
    // The actor keeps signing with the same key, so the later documents are
    // rejected without fetching the key again, once the cached key is tried:
    for (let i = 0; i < 3; i++) {
      const attempts: InboxVerificationAttempt[] = [];
      ok(
        !(await verifyJsonLd(small, {
          ...cachedOptions,
          [verificationObservation]: { attempts },
        })),
      );
      deepStrictEqual(triedModulusLengths(attempts), [2048]);
    }
    strictEqual(loader.loaded.length, loadedBefore);
    // The actor then rotates to a 4096-bit key under the same key ID, so
    // the key is fetched again:
    loader.rotate(keys.rsa2048, keys.rsa4096.publicKey);
    const activity = new Create({
      id: new URL(`${keys.rsa2048.actorId.href}/activities/2`),
      actor: keys.rsa2048.actorId,
      object: new Note({ content: "Hello" }),
    });
    const rotated = await signJsonLd(
      await activity.toJsonLd({ contextLoader: mockDocumentLoader }),
      keys.rsa4096.privateKey,
      keys.rsa2048.keyId,
      { contextLoader: mockDocumentLoader },
    );
    const attempts: InboxVerificationAttempt[] = [];
    ok(
      await verifyJsonLd(rotated, {
        ...cachedOptions,
        [verificationObservation]: { attempts },
      }),
    );
    ok(loader.loaded.length > loadedBefore);
    // Both the stale cached key and its replacement are tried, in order:
    deepStrictEqual(triedModulusLengths(attempts), [2048, 4096]);
  });

  await t.step("disabled", async () => {
    const loader = createPolicyTestDocumentLoader(allKeys, mockDocumentLoader);
    const disabled: SignaturePolicy = {
      linkedDataSignatures: { verify: false },
    };
    ok(
      !(await verifyJsonLd(large, {
        documentLoader: loader,
        contextLoader: mockDocumentLoader,
        signaturePolicy: disabled,
      })),
    );
    strictEqual(
      await verifySignature(large, {
        documentLoader: loader,
        contextLoader: mockDocumentLoader,
        signaturePolicy: disabled,
      }),
      null,
    );
    deepStrictEqual(loader.loaded, []);
    const attempts: InboxVerificationAttempt[] = [];
    await verifyJsonLd(large, {
      documentLoader: loader,
      contextLoader: mockDocumentLoader,
      signaturePolicy: disabled,
      [verificationObservation]: { attempts },
    });
    deepStrictEqual(
      attempts[0]?.status === "rejected" ? attempts[0].reason : null,
      { type: "policy-rejected", violation: "scheme-disabled" },
    );
  });
});

test("verifyObject() and verifyProof() apply the signature policy", async (t) => {
  const documentLoader = createPolicyTestDocumentLoader(
    allKeys,
    mockDocumentLoader,
  );
  const options = { documentLoader, contextLoader: mockDocumentLoader };
  const note = new Note({
    id: new URL(`${keys.ed25519.actorId.href}/notes/1`),
    attribution: keys.ed25519.actorId,
    content: "Hello",
  });
  const signed = await signObject(
    note,
    keys.ed25519.privateKey,
    keys.ed25519.keyId,
    options,
  );
  const jsonLd = await signed.toJsonLd({ format: "compact", ...options });
  const proof = (await Array.fromAsync(signed.getProofs(options)))[0];

  await t.step("allowed", async () => {
    const allowed: SignaturePolicy = {
      objectIntegrityProofs: { verify: { allow: ["eddsa-jcs-2022"] } },
    };
    ok(await verifyObject(Note, jsonLd, options));
    ok(
      await verifyObject(Note, jsonLd, {
        ...options,
        signaturePolicy: allowed,
      }),
    );
    ok(
      await verifyProof(jsonLd, proof, {
        ...options,
        signaturePolicy: allowed,
      }),
    );
  });

  await t.step("disabled", async () => {
    const disabled: SignaturePolicy = {
      objectIntegrityProofs: { verify: false },
    };
    strictEqual(
      await verifyObject(Note, jsonLd, {
        ...options,
        signaturePolicy: disabled,
      }),
      null,
    );
    strictEqual(
      await verifyProof(jsonLd, proof, {
        ...options,
        signaturePolicy: disabled,
      }),
      null,
    );
    // Even an object without any proof or attribution is not verified:
    const unsigned = await new Note({ content: "Unsigned" }).toJsonLd(options);
    ok(await verifyObject(Note, unsigned, options));
    strictEqual(
      await verifyObject(Note, unsigned, {
        ...options,
        signaturePolicy: disabled,
      }),
      null,
    );
    const attempts: InboxVerificationAttempt[] = [];
    await verifyObject(Note, jsonLd, {
      ...options,
      signaturePolicy: disabled,
      [verificationObservation]: { attempts },
    });
    deepStrictEqual(
      attempts[0]?.status === "rejected" ? attempts[0].reason : null,
      { type: "policy-rejected", violation: "scheme-disabled" },
    );
  });
});

test("verifyObject() skips proofs of a proof set that the policy does not allow", async (t) => {
  const documentLoader = createPolicyTestDocumentLoader(
    allKeys,
    mockDocumentLoader,
  );
  const options = { documentLoader, contextLoader: mockDocumentLoader };
  const allowed: SignaturePolicy = {
    objectIntegrityProofs: { verify: { allow: ["eddsa-jcs-2022"] } },
  };
  const signed = await signObject(
    new Note({
      id: new URL(`${keys.ed25519.actorId.href}/notes/proof-set`),
      attribution: keys.ed25519.actorId,
      content: "Hello",
    }),
    keys.ed25519.privateKey,
    keys.ed25519.keyId,
    options,
  );
  const jsonLd = (await signed.toJsonLd({
    format: "compact",
    ...options,
  })) as Record<string, unknown>;
  const proof = jsonLd.proof as Record<string, unknown>;
  // A proof of a cryptosuite that the policy does not allow, e.g., one that
  // Fedify does not support yet:
  const otherProof = { ...proof, cryptosuite: "mldsa44-jcs-2024" };
  const proofSet = { ...jsonLd, proof: [proof, otherProof] };

  await t.step("an allowed proof authenticates the object", async () => {
    ok(
      await verifyObject(Note, structuredClone(proofSet), {
        ...options,
        signaturePolicy: allowed,
      }),
    );
    // The order of the proofs does not matter:
    ok(
      await verifyObject(
        Note,
        { ...structuredClone(jsonLd), proof: [otherProof, proof] },
        { ...options, signaturePolicy: allowed },
      ),
    );
  });

  await t.step("without an allowed proof", async () => {
    const attempts: InboxVerificationAttempt[] = [];
    strictEqual(
      await verifyObject(
        Note,
        { ...structuredClone(jsonLd), proof: otherProof },
        {
          ...options,
          signaturePolicy: allowed,
          [verificationObservation]: { attempts },
        },
      ),
      null,
    );
    const checks = attempts[0]?.checks ?? [];
    strictEqual(checks.length, 1);
    deepStrictEqual(checks[0].status === "rejected" ? checks[0].reason : null, {
      type: "policy-rejected",
      violation: "algorithm-not-allowed",
    });
    // Even without an attribution, a rejected proof does not let the object
    // pass as if it had none:
    const { attributedTo: _, ...anonymous } = structuredClone(jsonLd);
    strictEqual(
      await verifyObject(
        Note,
        { ...anonymous, proof: otherProof },
        { ...options, signaturePolicy: allowed },
      ),
      null,
    );
  });

  await t.step(
    "an allowed proof that fails still fails the object",
    async () => {
      const tampered = { ...proof, proofValue: `${proof.proofValue}x` };
      strictEqual(
        await verifyObject(
          Note,
          { ...structuredClone(jsonLd), proof: [tampered, otherProof] },
          { ...options, signaturePolicy: allowed },
        ),
        null,
      );
    },
  );

  await t.step("a malformed proof still fails the object", async () => {
    const without = (property: string): Record<string, unknown> =>
      Object.fromEntries(
        Object.entries(otherProof).filter(([key]) => key !== property),
      );
    const malformed: [string, Record<string, unknown>][] = [
      ["without a cryptosuite", without("cryptosuite")],
      ["with an empty cryptosuite", { ...otherProof, cryptosuite: "" }],
      ["without a verification method", without("verificationMethod")],
      [
        "with another purpose",
        { ...otherProof, proofPurpose: "authentication" },
      ],
    ];
    for (const [name, malformedProof] of malformed) {
      for (const signaturePolicy of [undefined, allowed]) {
        const attempts: InboxVerificationAttempt[] = [];
        strictEqual(
          await verifyObject(
            Note,
            { ...structuredClone(jsonLd), proof: [proof, malformedProof] },
            {
              ...options,
              signaturePolicy,
              [verificationObservation]: { attempts },
            },
          ),
          null,
          `${name} (${signaturePolicy == null ? "no policy" : "allow list"})`,
        );
        // The malformed proof is not reported as one the policy rejects:
        ok(
          attempts.every((attempt) =>
            attempt.checks.every(
              (check) =>
                check.status !== "rejected" ||
                check.reason.type !== "policy-rejected",
            ),
          ),
          name,
        );
      }
    }
  });
});

test("verifyRequestDetailed() verifies a draft-cavage signature if RFC 9421 is turned off", async () => {
  const documentLoader = createPolicyTestDocumentLoader(
    allKeys,
    mockDocumentLoader,
  );
  const signed = await signTestRequest(
    keys.rsa4096,
    "draft-cavage-http-signatures-12",
  );
  // An extraneous Signature-Input header, which would make the request be
  // verified as RFC 9421:
  const headers = new Headers(signed.headers);
  headers.set("Signature-Input", 'sig1=("@method");keyid="https://x/#k"');
  const request = new Request(signed.url, {
    method: signed.method,
    headers,
    body: await signed.arrayBuffer(),
  });
  const options = { documentLoader, contextLoader: mockDocumentLoader };
  const rfc9421Disabled: SignaturePolicy = {
    httpMessageSignatures: { verify: false },
  };
  const result = await verifyRequestDetailed(request.clone() as Request, {
    ...options,
    signaturePolicy: rfc9421Disabled,
  });
  ok(result.verified, JSON.stringify(result));
  strictEqual(result.key.id?.href, keys.rsa4096.keyId.href);
  // An explicit spec is still respected:
  strictEqual(
    policyViolation(
      await verifyRequestDetailed(request.clone() as Request, {
        ...options,
        signaturePolicy: rfc9421Disabled,
        spec: "rfc9421",
      }),
    ),
    "scheme-disabled",
  );
  // If both schemes are turned off, the request is rejected as RFC 9421:
  strictEqual(
    policyViolation(
      await verifyRequestDetailed(request.clone() as Request, {
        ...options,
        signaturePolicy: {
          httpSignatures: { verify: false },
          httpMessageSignatures: { verify: false },
        },
      }),
    ),
    "scheme-disabled",
  );
});
