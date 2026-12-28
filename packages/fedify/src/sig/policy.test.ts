import { test } from "@fedify/fixture";
import {
  deepStrictEqual,
  doesNotMatch,
  match,
  notStrictEqual,
  ok,
  strictEqual,
  throws,
} from "node:assert/strict";
import {
  applySigningSettings,
  checkKeyAlgorithm,
  describeKeyAlgorithm,
  getProofVerificationCacheVariant,
  getSignaturePolicyWarnings,
  getSigningAlgorithms,
  getVerificationPolicy,
  keyMatchesAlgorithm,
  normalizeSignaturePolicy,
  normalizeSigningSettings,
  selectSigningKey,
  type SignaturePolicy,
} from "./policy.ts";

const rsaSha256 = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" } as const;

async function generateRsaKey(modulusLength: number): Promise<CryptoKeyPair> {
  return await crypto.subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    true,
    ["sign", "verify"],
  );
}

const rsa2048 = await generateRsaKey(2048);
const rsa3072 = await generateRsaKey(3072);
const rsa4096 = await generateRsaKey(4096);
const ed25519 = (await crypto.subtle.generateKey("Ed25519", true, [
  "sign",
  "verify",
])) as CryptoKeyPair;

test("normalizeSignaturePolicy() returns undefined for no policy", () => {
  strictEqual(normalizeSignaturePolicy(undefined), undefined);
});

test("normalizeSignaturePolicy() keeps valid policies", () => {
  const policy: SignaturePolicy = {
    httpSignatures: {
      sign: { prefer: [{ ...rsaSha256, minModulusLength: 3072 }] },
      verify: { allow: [rsaSha256] },
    },
    httpMessageSignatures: {
      sign: { mode: "first-match", prefer: [rsaSha256] },
      verify: { allow: [{ name: "Ed25519" }, rsaSha256] },
    },
    linkedDataSignatures: {
      sign: false,
      verify: {
        allow: [{ signatureType: "RsaSignature2017", algorithm: rsaSha256 }],
      },
    },
    objectIntegrityProofs: {
      sign: { prefer: ["eddsa-jcs-2022"] },
      verify: { allow: ["eddsa-jcs-2022"] },
    },
  };
  const normalized = normalizeSignaturePolicy(policy);
  deepStrictEqual(normalized, policy);
  ok(Object.isFrozen(normalized));
  ok(Object.isFrozen(normalized?.httpSignatures?.sign));
  // Idempotent:
  strictEqual(normalizeSignaturePolicy(normalized), normalized);
  // A copy does not share the input's mutability:
  notStrictEqual(normalized, policy);
});

test('normalizeSignaturePolicy() takes "default" as an omitted sign setting', () => {
  deepStrictEqual(
    normalizeSignaturePolicy({
      httpSignatures: { sign: "default" },
      objectIntegrityProofs: { sign: "default", verify: false },
    }),
    { httpSignatures: {}, objectIntegrityProofs: { verify: false } },
  );
  strictEqual(
    getSigningAlgorithms(
      { httpSignatures: { sign: "default" } },
      "httpSignatures",
    ),
    undefined,
  );
  // It is a signing setting only:
  throws(
    () =>
      normalizeSignaturePolicy({
        httpSignatures: { verify: "default" },
      } as unknown as SignaturePolicy),
    TypeError,
  );
});

test("normalizeSigningSettings()", () => {
  strictEqual(normalizeSigningSettings(undefined), undefined);
  strictEqual(normalizeSigningSettings(null), undefined);
  strictEqual(normalizeSigningSettings({}), undefined);
  strictEqual(
    normalizeSigningSettings({ httpSignatures: undefined }),
    undefined,
  );
  const settings = normalizeSigningSettings({
    httpSignatures: false,
    httpMessageSignatures: "default",
    linkedDataSignatures: {
      prefer: [{ signatureType: "RsaSignature2017", algorithm: rsaSha256 }],
    },
    objectIntegrityProofs: { prefer: ["eddsa-jcs-2022"] },
  });
  deepStrictEqual(settings, {
    httpSignatures: false,
    httpMessageSignatures: "default",
    linkedDataSignatures: {
      prefer: [{ signatureType: "RsaSignature2017", algorithm: rsaSha256 }],
    },
    objectIntegrityProofs: { prefer: ["eddsa-jcs-2022"] },
  });
  ok(Object.isFrozen(settings));
  ok(Object.isFrozen(settings?.linkedDataSignatures));
  // Normalized settings are returned as they are:
  strictEqual(normalizeSigningSettings(settings), settings);
  for (const invalid of [
    "default",
    [],
    { httpSignature: false },
    { httpSignatures: true },
    { httpSignatures: "disabled" },
    { httpSignatures: () => false },
    { httpSignatures: { prefer: [] } },
    { httpSignatures: { prefer: [{ name: "Ed25519" }] } },
    { httpSignatures: { allow: [rsaSha256] } },
    { objectIntegrityProofs: { prefer: ["unknown"] } },
  ]) {
    throws(() => normalizeSigningSettings(invalid), TypeError);
  }
  throws(
    () => normalizeSigningSettings({ httpSignatures: true }),
    /signing\.httpSignatures must be false, "default", or an object/,
  );
});

test("applySigningSettings()", () => {
  const policy = normalizeSignaturePolicy({
    httpSignatures: { sign: false, verify: { allow: [rsaSha256] } },
    httpMessageSignatures: { sign: false },
    linkedDataSignatures: { sign: false },
  });
  // Without settings, the policy is returned as it is:
  strictEqual(applySigningSettings(policy, undefined), policy);
  strictEqual(applySigningSettings(policy, {}), policy);
  strictEqual(applySigningSettings(undefined, undefined), undefined);
  const applied = applySigningSettings(policy, {
    httpSignatures: { prefer: [rsaSha256] },
    httpMessageSignatures: "default",
    objectIntegrityProofs: false,
  });
  deepStrictEqual(applied, {
    // The verify setting is kept:
    httpSignatures: {
      sign: { prefer: [rsaSha256] },
      verify: { allow: [rsaSha256] },
    },
    // A scheme that the settings leave out is kept:
    linkedDataSignatures: { sign: false },
    objectIntegrityProofs: { sign: false },
  });
  // The result is a normalized policy:
  strictEqual(normalizeSignaturePolicy(applied), applied);
  // Equal settings give the same policy object:
  strictEqual(
    applySigningSettings(policy, {
      objectIntegrityProofs: false,
      httpMessageSignatures: "default",
      httpSignatures: { prefer: [{ ...rsaSha256 }] },
    }),
    applied,
  );
  notStrictEqual(
    applySigningSettings(policy, { objectIntegrityProofs: false }),
    applied,
  );
  // Settings apply without a policy too, and nothing may be left:
  deepStrictEqual(applySigningSettings(undefined, { httpSignatures: false }), {
    httpSignatures: { sign: false },
  });
  strictEqual(
    applySigningSettings(
      { httpSignatures: { sign: false } },
      { httpSignatures: "default" },
    ),
    undefined,
  );
  throws(
    () => applySigningSettings(policy, { httpSignatures: true as never }),
    TypeError,
  );
});

test("normalizeSignaturePolicy() reflects changes to a reused policy", () => {
  const policy: {
    objectIntegrityProofs: { verify?: false | { allow: ["eddsa-jcs-2022"] } };
  } = { objectIntegrityProofs: {} };
  strictEqual(
    getVerificationPolicy(policy, "objectIntegrityProofs"),
    undefined,
  );
  policy.objectIntegrityProofs.verify = false;
  strictEqual(getVerificationPolicy(policy, "objectIntegrityProofs"), false);
  policy.objectIntegrityProofs.verify = { allow: ["eddsa-jcs-2022"] };
  deepStrictEqual(getVerificationPolicy(policy, "objectIntegrityProofs"), {
    allow: ["eddsa-jcs-2022"],
  });
});

test("normalizeSignaturePolicy() accepts Ed25519 only for RFC 9421 signing", () => {
  const policy: SignaturePolicy = {
    httpMessageSignatures: {
      sign: { prefer: [{ name: "Ed25519" }, rsaSha256] },
    },
  };
  deepStrictEqual(normalizeSignaturePolicy(policy), policy);
  deepStrictEqual(getSigningAlgorithms(policy, "httpMessageSignatures"), [
    { name: "Ed25519" },
    rsaSha256,
  ]);
  // HTTP Signatures (draft-cavage) can be signed only with RSA keys:
  throws(
    () =>
      normalizeSignaturePolicy({
        httpSignatures: {
          // @ts-expect-error: draft-cavage cannot be signed with Ed25519.
          sign: { prefer: [{ name: "Ed25519" }] },
        },
      }),
    { name: "TypeError", message: /Supported: "RSASSA-PKCS1-v1_5"\./ },
  );
  // An Ed25519 entry has no other properties:
  throws(
    () =>
      normalizeSignaturePolicy({
        httpMessageSignatures: {
          sign: {
            // @ts-expect-error: Ed25519 has no hash.
            prefer: [{ name: "Ed25519", hash: "SHA-256" }],
          },
        },
      }),
    {
      name: "TypeError",
      message: /Unknown property .*httpMessageSignatures\.sign\.prefer\[0\]/,
    },
  );
});

test("getProofVerificationCacheVariant()", () => {
  strictEqual(getProofVerificationCacheVariant(undefined), undefined);
  strictEqual(
    getProofVerificationCacheVariant({ httpSignatures: { verify: false } }),
    undefined,
  );
  strictEqual(
    getProofVerificationCacheVariant({
      objectIntegrityProofs: { sign: false },
    }),
    undefined,
  );
  const disabled = getProofVerificationCacheVariant({
    objectIntegrityProofs: { verify: false },
  });
  const allowed = getProofVerificationCacheVariant({
    objectIntegrityProofs: { verify: { allow: ["eddsa-jcs-2022"] } },
  });
  ok(disabled != null);
  ok(allowed != null);
  notStrictEqual(disabled, allowed);
  strictEqual(
    getProofVerificationCacheVariant({
      objectIntegrityProofs: {
        verify: { allow: ["eddsa-jcs-2022", "eddsa-jcs-2022"] },
      },
    }),
    allowed,
  );
});

test("normalizeSignaturePolicy() rejects invalid policies", () => {
  const invalid: unknown[] = [
    { httpSignatures: { sign: { prefer: [] } } },
    { httpSignatures: { verify: { allow: [] } } },
    { objectIntegrityProofs: { verify: { allow: [] } } },
    { httpSignatures: { sign: { prefer: [{ name: "ECDSA" }] } } },
    { httpSignatures: { sign: { prefer: [{ name: "Ed25519" }] } } },
    { httpMessageSignatures: { sign: { prefer: [{ name: "ECDSA" }] } } },
    {
      httpSignatures: {
        sign: { prefer: [{ name: "RSASSA-PKCS1-v1_5", hash: "SHA-512" }] },
      },
    },
    {
      httpSignatures: {
        sign: { prefer: [{ name: "RSASSA-PKCS1-v1_5" }] },
      },
    },
    {
      httpSignatures: {
        sign: { prefer: [{ ...rsaSha256, minModulusLength: 0 }] },
      },
    },
    {
      httpSignatures: {
        sign: { prefer: [{ ...rsaSha256, minModulusLength: -2048 }] },
      },
    },
    {
      httpSignatures: {
        sign: { prefer: [{ ...rsaSha256, minModulusLength: 2048.5 }] },
      },
    },
    {
      httpSignatures: {
        sign: { prefer: [{ ...rsaSha256, minModulusLength: "2048" }] },
      },
    },
    { objectIntegrityProofs: { sign: { prefer: ["mldsa44-jcs-2024"] } } },
    { objectIntegrityProofs: { sign: { mode: "multiple", prefer: [] } } },
    {
      objectIntegrityProofs: {
        sign: { mode: "multiple", prefer: ["eddsa-jcs-2022"] },
      },
    },
    { httpSignatures: { sign: { mode: "first-match", prefer: [rsaSha256] } } },
    {
      linkedDataSignatures: {
        verify: { allow: [{ signatureType: "Ed25519Signature2020" }] },
      },
    },
    {
      linkedDataSignatures: {
        verify: {
          allow: [
            {
              signatureType: "RsaSignature2017",
              algorithm: { name: "Ed25519" },
            },
          ],
        },
      },
    },
    { httpSignatures: { sign: true } },
    { httpSignatures: { verify: null } },
    { httpSignatures: false },
    { unknownScheme: {} },
    { httpSignatures: { verify: { allow: [rsaSha256], require: true } } },
  ];
  for (const policy of invalid) {
    throws(
      () => normalizeSignaturePolicy(policy as SignaturePolicy),
      TypeError,
      JSON.stringify(policy),
    );
  }
});

test("normalizeSignaturePolicy() rejects sparse lists", () => {
  // Built at run time, so that the holes are not linted away:
  const sparse = <T>(...entries: T[]): T[] => {
    const list = new Array<T>(entries.length * 2 - 1);
    for (const [i, entry] of entries.entries()) list[i * 2] = entry;
    return list;
  };
  const lds = { signatureType: "RsaSignature2017" } as const;
  const lists: Record<string, unknown[]> = {
    rsa: sparse(rsaSha256, rsaSha256),
    lds: sparse(lds, lds),
    cryptosuite: sparse("eddsa-jcs-2022", "eddsa-jcs-2022"),
  };
  const policies = [
    { httpSignatures: { sign: { prefer: new Array(1) } } },
    { httpSignatures: { verify: { allow: new Array(1) } } },
    { httpSignatures: { sign: { prefer: lists.rsa } } },
    { httpMessageSignatures: { sign: { prefer: new Array(1) } } },
    { httpMessageSignatures: { verify: { allow: lists.rsa } } },
    { linkedDataSignatures: { sign: { prefer: new Array(1) } } },
    { linkedDataSignatures: { verify: { allow: lists.lds } } },
    { objectIntegrityProofs: { sign: { prefer: new Array(1) } } },
    { objectIntegrityProofs: { verify: { allow: lists.cryptosuite } } },
  ];
  for (const policy of policies) {
    throws(
      () => normalizeSignaturePolicy(policy as SignaturePolicy),
      TypeError,
      JSON.stringify(policy),
    );
  }
  // The same lists without holes are valid:
  deepStrictEqual(
    normalizeSignaturePolicy({
      httpSignatures: { sign: { prefer: [rsaSha256, rsaSha256] } },
    })?.httpSignatures?.sign,
    { prefer: [rsaSha256, rsaSha256] },
  );
});

test("getSigningAlgorithms() and getVerificationPolicy()", () => {
  const policy: SignaturePolicy = {
    httpSignatures: { sign: false },
    linkedDataSignatures: {
      sign: { prefer: [{ signatureType: "RsaSignature2017" }] },
    },
    objectIntegrityProofs: {
      sign: { prefer: ["eddsa-jcs-2022"] },
      verify: false,
    },
  };
  strictEqual(getSigningAlgorithms(policy, "httpSignatures"), false);
  strictEqual(getSigningAlgorithms(policy, "httpMessageSignatures"), undefined);
  strictEqual(getSigningAlgorithms(undefined, "httpSignatures"), undefined);
  deepStrictEqual(getSigningAlgorithms(policy, "linkedDataSignatures"), [
    rsaSha256,
  ]);
  deepStrictEqual(getSigningAlgorithms(policy, "objectIntegrityProofs"), [
    { name: "Ed25519" },
  ]);
  strictEqual(getVerificationPolicy(policy, "objectIntegrityProofs"), false);
  strictEqual(getVerificationPolicy(policy, "httpSignatures"), undefined);
});

test("keyMatchesAlgorithm() checks the modulus length bound", () => {
  const floor3072 = { ...rsaSha256, minModulusLength: 3072 } as const;
  ok(!keyMatchesAlgorithm(rsa2048.publicKey, floor3072));
  ok(keyMatchesAlgorithm(rsa3072.publicKey, floor3072));
  ok(keyMatchesAlgorithm(rsa4096.publicKey, floor3072));
  ok(keyMatchesAlgorithm(rsa2048.privateKey, rsaSha256));
  ok(!keyMatchesAlgorithm(ed25519.publicKey, rsaSha256));
  ok(keyMatchesAlgorithm(ed25519.publicKey, { name: "Ed25519" }));
  ok(!keyMatchesAlgorithm(rsa4096.publicKey, { name: "Ed25519" }));
});

test("checkKeyAlgorithm() tells why a key is rejected", () => {
  const allow = [{ ...rsaSha256, minModulusLength: 3072 }] as const;
  strictEqual(checkKeyAlgorithm(rsa2048.publicKey, allow), "key-too-small");
  strictEqual(checkKeyAlgorithm(rsa3072.publicKey, allow), null);
  strictEqual(checkKeyAlgorithm(rsa4096.publicKey, allow), null);
  strictEqual(
    checkKeyAlgorithm(ed25519.publicKey, allow),
    "algorithm-not-allowed",
  );
  strictEqual(
    checkKeyAlgorithm(rsa2048.publicKey, [{ name: "Ed25519" }]),
    "algorithm-not-allowed",
  );
});

test("selectSigningKey() picks the first key of the first matching entry", () => {
  const keys = [
    { id: "rsa2048", privateKey: rsa2048.privateKey },
    { id: "ed25519", privateKey: ed25519.privateKey },
    { id: "rsa4096", privateKey: rsa4096.privateKey },
    { id: "rsa3072", privateKey: rsa3072.privateKey },
  ];
  strictEqual(selectSigningKey([rsaSha256], keys)?.id, "rsa2048");
  strictEqual(
    selectSigningKey([{ ...rsaSha256, minModulusLength: 3072 }], keys)?.id,
    "rsa4096",
  );
  strictEqual(
    selectSigningKey([{ name: "Ed25519" }, rsaSha256], keys)?.id,
    "ed25519",
  );
  strictEqual(
    selectSigningKey(
      [{ ...rsaSha256, minModulusLength: 8192 }, { name: "Ed25519" }],
      keys,
    )?.id,
    "ed25519",
  );
  strictEqual(
    selectSigningKey([{ ...rsaSha256, minModulusLength: 8192 }], keys),
    null,
  );
  strictEqual(selectSigningKey([rsaSha256], []), null);
});

test("describeKeyAlgorithm() describes keys without key material", () => {
  deepStrictEqual(describeKeyAlgorithm(rsa3072.privateKey), {
    algorithm: "RSASSA-PKCS1-v1_5",
    hash: "SHA-256",
    modulusLength: 3072,
  });
  deepStrictEqual(describeKeyAlgorithm(ed25519.privateKey), {
    algorithm: "Ed25519",
  });
});

test("getSignaturePolicyWarnings()", () => {
  deepStrictEqual(getSignaturePolicyWarnings(undefined, {}), []);
  deepStrictEqual(
    getSignaturePolicyWarnings({ httpSignatures: { sign: false } }, {}),
    [],
  );
  strictEqual(
    getSignaturePolicyWarnings(
      { httpMessageSignatures: { sign: false } },
      { firstKnock: "rfc9421" },
    ).length,
    1,
  );
  // An omitted firstKnock is "rfc9421", its default:
  strictEqual(
    getSignaturePolicyWarnings({ httpMessageSignatures: { sign: false } }, {})
      .length,
    1,
  );
  deepStrictEqual(
    getSignaturePolicyWarnings(
      { httpMessageSignatures: { sign: false } },
      { firstKnock: "draft-cavage-http-signatures-12" },
    ),
    [],
  );
  strictEqual(
    getSignaturePolicyWarnings(
      { httpSignatures: { sign: false } },
      { firstKnock: "draft-cavage-http-signatures-12" },
    ).length,
    1,
  );
  // If both HTTP signature schemes are turned off for signing, neither is
  // used instead of the other, whichever firstKnock is:
  const unsigned: SignaturePolicy = {
    httpSignatures: { sign: false },
    httpMessageSignatures: { sign: false },
  };
  for (const firstKnock of [
    undefined,
    "rfc9421",
    "draft-cavage-http-signatures-12",
  ] as const) {
    const warnings = getSignaturePolicyWarnings(unsigned, { firstKnock });
    strictEqual(warnings.length, 1, firstKnock);
    match(warnings[0], /without HTTP signatures/);
    doesNotMatch(warnings[0], /instead/);
  }
  const allDisabled: SignaturePolicy = {
    httpSignatures: { verify: false },
    httpMessageSignatures: { verify: false },
    linkedDataSignatures: { verify: false },
    objectIntegrityProofs: { verify: false },
  };
  strictEqual(getSignaturePolicyWarnings(allDisabled, {}).length, 1);
  strictEqual(
    getSignaturePolicyWarnings(allDisabled, {
      skipSignatureVerification: true,
    }).length,
    0,
  );
});
