// Type-level tests of the maxAttempts option of Context.sendActivity().  The
// option is a discriminated union intersected with the existing option types,
// so which calls the overloads accept depends on how TypeScript narrows and
// checks excess properties.  The calls below are type-checked by
// `mise run check:types`, but never run: an accepted call is written plainly,
// and a rejected one is marked with @ts-expect-error, which fails the check if
// the call becomes accepted.
import { test } from "@fedify/fixture";
import type { Activity, Recipient } from "@fedify/vocab";
import { strictEqual } from "node:assert/strict";
import type {
  Context,
  SendActivityAttemptOptions,
  SendActivityOptions,
  SendActivityOptionsForCollection,
} from "./context.ts";

interface ExtendedOptions extends SendActivityOptions {
  readonly label?: string;
}

interface ExtendedCollectionOptions extends SendActivityOptionsForCollection {
  readonly label?: string;
}

async function sendActivityCalls(
  ctx: Context<void>,
  recipient: Recipient,
  activity: Activity,
  flag: boolean,
  options: SendActivityOptions,
  collectionOptions: SendActivityOptionsForCollection,
  extended: ExtendedOptions,
  extendedCollection: ExtendedCollectionOptions,
): Promise<void> {
  const sender = { identifier: "alice" };

  // Accepted, for explicit recipients and for followers:
  await ctx.sendActivity(sender, recipient, activity, { maxAttempts: 1 });
  await ctx.sendActivity(sender, "followers", activity, { maxAttempts: 1 });
  await ctx.sendActivity(sender, recipient, activity, {
    immediate: false,
    maxAttempts: 1,
  });
  await ctx.sendActivity(sender, "followers", activity, {
    immediate: false,
    maxAttempts: 1,
    syncCollection: true,
  });
  await ctx.sendActivity(sender, recipient, activity, {
    maxAttempts: undefined,
  });
  await ctx.sendActivity(sender, "followers", activity, {
    maxAttempts: undefined,
  });
  await ctx.sendActivity(sender, recipient, activity, { immediate: flag });
  await ctx.sendActivity(sender, "followers", activity, { immediate: flag });
  if (!flag) {
    await ctx.sendActivity(sender, recipient, activity, {
      immediate: flag,
      maxAttempts: 1,
    });
    await ctx.sendActivity(sender, "followers", activity, {
      immediate: flag,
      maxAttempts: 1,
    });
  }
  // Existing option types still pass through wrappers unchanged:
  await ctx.sendActivity(sender, recipient, activity, options);
  await ctx.sendActivity(sender, "followers", activity, collectionOptions);
  await ctx.sendActivity(sender, recipient, activity, extended);
  await ctx.sendActivity(sender, "followers", activity, extendedCollection);
  // Reusable options, as the documentation shows them:
  const reusable = {
    maxAttempts: 3,
    orderingKey: "key",
  } satisfies SendActivityOptions & SendActivityAttemptOptions;
  await ctx.sendActivity(sender, recipient, activity, reusable);

  // Rejected: maxAttempts with immediate delivery, or with an immediate value
  // that may be true.  Each call is on one line, as TypeScript reports an
  // unmatched overload at a position that depends on the call's layout:
  const [s, r, a, f] = [sender, recipient, activity, "followers"] as const;
  const [o, c] = [options, collectionOptions];
  // @ts-expect-error: immediate must be false or omitted.
  await ctx.sendActivity(s, r, a, { immediate: true, maxAttempts: 1 });
  // @ts-expect-error: immediate must be false or omitted.
  await ctx.sendActivity(s, f, a, { immediate: true, maxAttempts: 1 });
  // @ts-expect-error: immediate may be true.
  await ctx.sendActivity(s, r, a, { immediate: flag, maxAttempts: 1 });
  // @ts-expect-error: immediate may be true.
  await ctx.sendActivity(s, f, a, { immediate: flag, maxAttempts: 1 });
  // @ts-expect-error: the spread immediate may be true.
  await ctx.sendActivity(s, r, a, { ...o, maxAttempts: 1 });
  // @ts-expect-error: the spread immediate may be true.
  await ctx.sendActivity(s, f, a, { ...c, maxAttempts: 1 });
  // The existing option types do not know the new option, deliberately:
  // @ts-expect-error: maxAttempts is not part of SendActivityOptions.
  const plain: SendActivityOptions = { maxAttempts: 1 };
  await ctx.sendActivity(sender, recipient, activity, plain);
}

test("the maxAttempts overloads are type-checked, not run", () => {
  strictEqual(typeof sendActivityCalls, "function");
});
