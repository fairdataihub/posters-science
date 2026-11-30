<script setup lang="ts">
import { resolveMaintenanceMessage } from "#shared/utils/maintenance";

// The "Private drafts only" badge on the Figshare card in the repository
// picker. Hovering or tapping it says why runs stop at a private draft here.
const { figshare, messageFor } = useMaintenance();

const reason = computed(() => {
  const state = figshare.value;

  // An admin set Figshare to drafts only. Test sites on figsh.com follow the
  // production rules, so they only land here too.
  if (!state || state.draftReason !== "site") return "maintenance" as const;

  // A test site whose runs may reach figshare.com.
  return state.localSite ? ("local" as const) : ("staging" as const);
});

const STAGING_NOTE =
  "This is a test site, so runs stop at a private draft. Drafts are made on the real figshare.com, where a published test would be permanent and only Figshare support could take it down.";
</script>

<template>
  <UPopover mode="hover" enable-touch :open-delay="100">
    <UBadge
      color="neutral"
      variant="subtle"
      trailing-icon="i-lucide-info"
      class="cursor-help"
    >
      Private drafts only
    </UBadge>

    <template #content>
      <p class="max-w-xs p-3 text-left text-sm">
        <template v-if="reason === 'local'">
          Local development, so runs stop at a private draft for safety. Admins
          can change this in the
          <ULink
            to="/admin?tab=maintenance"
            class="text-primary font-medium underline"
          >
            Maintenance tab</ULink
          >.
        </template>

        <template v-else-if="reason === 'maintenance'">
          {{
            resolveMaintenanceMessage(
              "figsharePublish",
              messageFor("figsharePublish"),
            )
          }}
        </template>

        <template v-else>{{ STAGING_NOTE }}</template>
      </p>
    </template>
  </UPopover>
</template>
