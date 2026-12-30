<script setup lang="ts">
import ZenodoAccountStatus from "~/components/share/ZenodoAccountStatus.vue";
import { zenodoSiteName } from "~/utils/zenodoSite";
import type { useZenodoReleaseConnection } from "~/composables/useZenodoReleaseConnection";

export type ZenodoReleaseConnection = ReturnType<
  typeof useZenodoReleaseConnection
>;

const props = defineProps<{
  zenodo: ZenodoReleaseConnection;
  /** The page shows the connected-account card itself, somewhere else. */
  hideAccountStatus?: boolean;
}>();

const {
  zenodoSignInTab,
  zenodoPersonalToken,
  zenodoSignInTabs,
  zenodoSignInMethod,
  zenodoLoginUrl,
  zenodoTokenSignIn,
  zenodoPersonalTokenExpired,
  zenodoOAuthPausedMessage,
  zenodoNewTokenUrl,
  zenodoTokenError,
  zenodoTokenConnecting,
  zenodoTokensUrl,
  zenodoSiteUrl,
  maintenanceMessageFor,
  handleZenodoSignIn,
  handleZenodoTokenConnect,
  zenodoLoading,
  zenodoConfigError,
  zenodoUnavailableMessage,
  zenodoTokenExists,
  zenodoAccount,
  zenodoDisconnecting,
  zenodoPersonalTokenExpiresAtLabel,
  handleZenodoDisconnect,
} = props.zenodo;

/** "zenodo.org" or "sandbox.zenodo.org", to match where posters go. */
const zenodoSiteHost = computed(() => zenodoSiteName(zenodoSiteUrl.value));
</script>

<template>
  <UiSpinner v-if="zenodoLoading" class="py-8" />

  <UAlert
    v-else-if="zenodoConfigError"
    color="error"
    variant="subtle"
    icon="i-lucide-circle-x"
    title="Zenodo publishing isn't available right now"
    :description="
      zenodoUnavailableMessage ||
      'Please try again later, or download your files instead.'
    "
  />

  <template v-else-if="!zenodoTokenExists">
    <p v-if="zenodoSignInMethod" class="mb-5 text-sm">
      Connect your Zenodo account to publish. No account yet?
      <template v-if="zenodoSiteUrl">
        Create one at
        <ULink
          :to="zenodoSiteUrl"
          target="_blank"
          class="text-primary underline"
        >
          {{ zenodoSiteHost }}</ULink
        >.
      </template>

      <template v-else>Create one on Zenodo first.</template>
    </p>

    <UTabs
      v-if="zenodoLoginUrl && zenodoTokenSignIn"
      v-model="zenodoSignInTab"
      :items="zenodoSignInTabs"
      :content="false"
      class="mb-5 w-full"
    />

    <template v-if="zenodoSignInMethod === 'oauth'">
      <h4 class="mb-4 text-sm font-semibold">
        Connect with your email and password
      </h4>

      <UAlert
        color="warning"
        variant="subtle"
        icon="i-lucide-triangle-alert"
        class="mb-5"
        title="This sign-in may fail or need more than one try"
      >
        <template #description>
          It's a known Zenodo issue, reported in this
          <ULink
            to="https://github.com/zenodo/zenodo-rdm/issues/1484"
            target="_blank"
            class="text-primary underline"
            >GitHub issue</ULink
          >.{{
            zenodoTokenSignIn
              ? " A personal access token is more reliable."
              : ""
          }}
        </template>
      </UAlert>

      <UButton color="primary" size="lg" @click="handleZenodoSignIn">
        Sign in to Zenodo
      </UButton>
    </template>

    <div v-else-if="zenodoSignInMethod === 'token'">
      <h4 class="mb-4 text-sm font-semibold">
        Connect with a personal access token
      </h4>

      <UAlert
        v-if="zenodoPersonalTokenExpired"
        color="warning"
        variant="soft"
        icon="i-lucide-clock"
        class="mb-4"
        title="Your personal access token was deleted"
        description="We delete tokens one hour after you connect. Create a new one on Zenodo to continue."
      />

      <p v-if="zenodoOAuthPausedMessage" class="mb-4 text-sm">
        {{ zenodoOAuthPausedMessage }}
      </p>

      <ol class="mb-5 list-inside list-decimal space-y-2 text-sm">
        <li>
          Open Zenodo's
          <ULink
            :to="zenodoNewTokenUrl"
            target="_blank"
            class="text-primary underline"
            >new token page</ULink
          >
          and sign in if asked.
        </li>

        <li>
          Name it <strong>Posters.science</strong>
          and tick
          <strong>deposit:write</strong>

          and <strong>deposit:actions</strong>.
        </li>

        <li>Click <strong>Create</strong> and paste the token below.</li>
      </ol>

      <form class="mb-5" @submit.prevent="handleZenodoTokenConnect">
        <UFormField
          label="Personal access token"
          name="zenodoPersonalToken"
          :error="zenodoTokenError || false"
        >
          <div class="flex flex-col gap-3 sm:flex-row">
            <UInput
              v-model="zenodoPersonalToken"
              type="password"
              autocomplete="off"
              spellcheck="false"
              data-1p-ignore
              data-lpignore="true"
              placeholder="Paste your token"
              class="w-full sm:max-w-md"
              :disabled="zenodoTokenConnecting"
            />

            <UButton
              type="submit"
              color="primary"
              :loading="zenodoTokenConnecting"
              :disabled="!zenodoPersonalToken.trim()"
            >
              Connect to Zenodo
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
          It's stored encrypted and only used to publish your posters. It stays
          active on Zenodo until you delete it in
          <ULink
            :to="zenodoTokensUrl"
            target="_blank"
            class="text-primary underline"
            >your Zenodo applications</ULink
          >.
        </template>
      </UAlert>
    </div>

    <UAlert
      v-else
      color="warning"
      variant="subtle"
      icon="material-symbols:build"
      title="Connecting to Zenodo is paused"
      :description="
        maintenanceMessageFor('zenodoToken') ||
        'Please try again later, or download your files instead.'
      "
    />
  </template>

  <template v-else>
    <ZenodoAccountStatus
      v-if="!hideAccountStatus"
      class="mb-4"
      :account="zenodoAccount"
      :disconnecting="zenodoDisconnecting"
      @disconnect="handleZenodoDisconnect"
    />

    <p v-if="zenodoPersonalTokenExpiresAtLabel" class="text-muted mb-4 text-xs">
      Connected with a personal access token until
      {{ zenodoPersonalTokenExpiresAtLabel }}.
    </p>

    <slot />
  </template>
</template>
