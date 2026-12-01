<script setup lang="ts">
import type { FigshareFormStatus } from "#shared/types/figsharePublishForm";
import { parseApiError } from "~/utils/apiError";

// Connecting a Figshare account, shared by the single poster and bulk upload
// forms. Not connected: the sign-in options. Connected: who is connected,
// with Disconnect. The parent refreshes its status on `changed`.
const props = defineProps<{
  status: FigshareFormStatus;
  /** Query for /api/figshare/authorize: the poster or bulk upload to return to. */
  authorizeQuery: { posterId: string } | { bulkJobId: string };
  /** Extra Umami event data, such as the poster or bulk upload id. */
  trackingData?: Record<string, string>;
}>();

const emit = defineEmits<{ changed: [] }>();

const route = useRoute();
const toast = useToast();

// Sign-in method tabs, shown when both ways are available.
const signInTabs = [
  {
    label: "Connect with a personal token",
    icon: "i-lucide-key-round",
    value: "token" as const,
  },
  {
    label: "Sign in with Figshare",
    icon: "i-lucide-log-in",
    value: "oauth" as const,
  },
];
// Coming back from Sign in with Figshare with an error opens that tab again.
const signInTab = ref<"token" | "oauth">(
  route.query.figshareError ? "oauth" : "token",
);
const signInMethod = computed<"token" | "oauth" | null>(() => {
  const value = props.status;

  if (value.oauthAvailable && value.tokenSignIn) return signInTab.value;
  if (value.oauthAvailable) return "oauth";
  if (value.tokenSignIn) return "token";

  return null;
});

const oauthError = computed(() => {
  const value = route.query.figshareError;
  // A short OAuth error code from the callback, such as invalid_request.
  const reason =
    typeof route.query.figshareReason === "string" &&
    /^[a-z_]{1,64}$/.test(route.query.figshareReason)
      ? route.query.figshareReason
      : "";

  if (value === "declined") {
    return "You cancelled signing in on Figshare. Try again, or connect with a personal token instead.";
  }

  if (value === "refused") {
    return `Figshare didn't sign you in${reason ? ` (Figshare said: ${reason})` : ""}. Try again, or connect with a personal token instead.`;
  }

  if (value === "exchange") {
    return "Figshare didn't finish connecting your account. Try again in a few minutes, or connect with a personal token instead.";
  }

  return "";
});

function signInWithFigshare() {
  window.umami?.track("figshare_oauth_started", props.trackingData);
  window.location.href = `/api/figshare/authorize?${new URLSearchParams(props.authorizeQuery).toString()}`;
}

const personalToken = ref("");
const tokenConnecting = ref(false);
const tokenError = ref("");

async function connectWithToken() {
  if (!personalToken.value.trim() || tokenConnecting.value) return;

  tokenConnecting.value = true;
  tokenError.value = "";

  try {
    await $fetch("/api/figshare/token", {
      method: "POST",
      body: { token: personalToken.value },
    });

    personalToken.value = "";
    window.umami?.track("figshare_token_connected", props.trackingData);
    emit("changed");
  } catch (error) {
    const { statusMessage } = parseApiError(error);

    tokenError.value =
      statusMessage ?? "Could not connect to Figshare. Please try again.";
  } finally {
    tokenConnecting.value = false;
  }
}

const disconnecting = ref(false);

async function disconnect() {
  disconnecting.value = true;

  try {
    await $fetch("/api/figshare/disconnect", { method: "POST" });
    emit("changed");
  } catch (error) {
    toast.add({
      title: "Could not disconnect from Figshare",
      description: error instanceof Error ? error.message : "Try again.",
      color: "error",
    });
  } finally {
    disconnecting.value = false;
  }
}

const expiresAtLabel = computed(() =>
  props.status.tokenType === "personal" && props.status.expiresAt
    ? new Date(props.status.expiresAt).toLocaleTimeString("en-US", {
        hour: "numeric",
        minute: "2-digit",
      })
    : "",
);
</script>

<template>
  <!-- Not connected -->
  <div v-if="!status.connected">
    <UAlert
      v-if="oauthError"
      color="warning"
      variant="subtle"
      icon="i-lucide-triangle-alert"
      class="mb-4"
      :title="oauthError"
    />

    <UAlert
      v-if="status.message"
      color="warning"
      variant="soft"
      :icon="status.personalTokenExpired ? 'i-lucide-clock' : 'i-lucide-info'"
      class="mb-4"
      :title="status.message"
    />

    <p class="mb-5 text-sm">
      If you don't have a Figshare account yet, create one at
      <ULink
        to="https://figshare.com"
        target="_blank"
        class="text-primary underline"
        >figshare.com</ULink
      >
      first. Then connect it with Posters.science
      {{
        status.oauthAvailable && status.tokenSignIn
          ? "using one of the two options below:"
          : "using the option below:"
      }}
    </p>

    <UTabs
      v-if="status.oauthAvailable && status.tokenSignIn"
      v-model="signInTab"
      :items="signInTabs"
      :content="false"
      class="mb-5 w-full"
    />

    <template v-if="signInMethod === 'oauth'">
      <p class="mb-4 text-sm">
        You will be sent to Figshare to sign in and allow Posters.science to
        publish on your behalf, then brought back here.
      </p>

      <UButton color="primary" size="lg" @click="signInWithFigshare">
        Sign in to Figshare
      </UButton>
    </template>

    <div v-else-if="signInMethod === 'token'">
      <h4 class="mb-4 text-sm font-semibold">
        Connect your Figshare account with a personal token
      </h4>

      <ol class="mb-5 list-inside list-decimal space-y-2 text-sm">
        <li>Sign in to your Figshare account.</li>

        <li>
          Open the
          <ULink
            :to="status.applicationsUrl"
            target="_blank"
            class="text-primary underline"
            >Integrations page</ULink
          >
          (your user icon in the top right, then Integrations).
        </li>

        <li>
          Scroll to Personal tokens and click Create Personal Token. Describe it
          as Posters.science and save it.
        </li>

        <li>Copy the token and paste it below. Figshare only shows it once.</li>
      </ol>

      <form class="mb-5" @submit.prevent="connectWithToken">
        <UFormField
          label="Personal token"
          name="figsharePersonalToken"
          :error="tokenError || undefined"
        >
          <div class="flex flex-col gap-3 sm:flex-row">
            <UInput
              v-model="personalToken"
              type="password"
              autocomplete="off"
              spellcheck="false"
              data-1p-ignore
              data-lpignore="true"
              placeholder="Paste your token"
              class="w-full sm:max-w-md"
              :disabled="tokenConnecting"
            />

            <UButton
              type="submit"
              color="primary"
              :loading="tokenConnecting"
              :disabled="!personalToken.trim()"
            >
              Connect to Figshare
            </UButton>
          </div>
        </UFormField>
      </form>

      <UAlert
        color="info"
        variant="subtle"
        icon="i-lucide-clock"
        title="We keep your token for one hour at most"
      >
        <template #description>
          Figshare personal tokens give full access to your Figshare account,
          because Figshare has no narrower permission. We check the token with
          Figshare, store it encrypted and only use it to publish the posters
          you choose. We delete it from Posters.science one hour after you
          connect, or sooner if you disconnect. The token stays active on
          Figshare until you delete it on the
          <ULink
            :to="status.applicationsUrl"
            target="_blank"
            class="text-primary underline"
            >Integrations page</ULink
          >.
        </template>
      </UAlert>
    </div>
  </div>

  <!-- Connected -->
  <div v-else>
    <div
      class="border-default mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border px-4 py-3"
    >
      <div class="flex min-w-0 items-center gap-3">
        <UIcon
          name="i-lucide-circle-check"
          class="text-success size-5 shrink-0"
        />

        <div class="min-w-0">
          <p class="truncate text-sm font-medium">
            Connected as {{ status.account?.name }}
          </p>

          <p
            v-if="status.account?.email || status.account?.institutional"
            class="text-muted truncate text-xs"
          >
            {{ status.account?.email }}
            <template v-if="status.account?.institutional">
              {{ status.account?.email ? " · " : "" }}Institutional account
            </template>
          </p>
        </div>
      </div>

      <UButton
        color="neutral"
        variant="outline"
        size="sm"
        :loading="disconnecting"
        @click="disconnect"
      >
        Disconnect
      </UButton>
    </div>

    <p v-if="expiresAtLabel" class="text-muted mb-4 text-xs">
      Connected with a personal token. We will delete it from Posters.science at
      {{ expiresAtLabel }}. You can also delete it on Figshare under
      Integrations.
    </p>
  </div>
</template>
