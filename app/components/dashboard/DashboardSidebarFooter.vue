<script setup lang="ts">
import type { DropdownMenuItem, NavigationMenuItem } from "@nuxt/ui";
import { userAvatarUrl } from "#shared/utils/profile";
defineProps<{ collapsed?: boolean }>();
const { user } = useUserSession();
const { logout } = useAccountMenu();
const open = ref(false);
const feedbackOpen = useState("feedbackOpen", () => false);
const name = computed(() =>
  [user.value?.givenName, user.value?.familyName].filter(Boolean).join(" "),
);
const menu = computed<DropdownMenuItem[][]>(() => [
  [{ label: user.value?.emailAddress || name.value, type: "label" }],
  [
    { label: "View profile", icon: "i-lucide-circle-user", to: "/profile/me" },
    { label: "Settings", icon: "i-lucide-settings", to: "/settings" },
    ...(user.value?.role === "admin"
      ? [
          {
            label: "Admin control panel",
            icon: "i-lucide-shield",
            to: "/admin",
          },
        ]
      : []),
  ],
  [{ label: "Log out", icon: "i-lucide-log-out", onSelect: logout }],
]);
const help: NavigationMenuItem[] = [
  {
    label: "Documentation",
    icon: "i-lucide-book-open",
    to: "https://docs.posters.science",
    target: "_blank",
  },
  { label: "FAQ", icon: "i-lucide-circle-help", to: "/faq" },
  {
    label: "Contact Us",
    icon: "i-lucide-message-circle",
    onSelect: () => {
      feedbackOpen.value = true;
    },
  },
  { label: "Terms of Use", icon: "i-lucide-scroll-text", to: "/terms" },
  { label: "Privacy Policy", icon: "i-lucide-shield-check", to: "/privacy" },
];
</script>
<template>
  <div class="w-full space-y-3" aria-label="Account and support">
    <UNavigationMenu
      :items="help"
      :collapsed="collapsed"
      orientation="vertical"
      tooltip
      aria-label="Help"
    />

    <div
      class="border-default flex items-center gap-2 border-t pt-3"
      :class="collapsed ? 'flex-col' : ''"
    >
      <UDropdownMenu
        v-model:open="open"
        :items="menu"
        :content="{ side: 'top', align: 'start' }"
        :ui="{ content: 'min-w-56' }"
        ><UButton
          color="neutral"
          variant="outline"
          class="hover:bg-elevated focus-visible:ring-primary flex min-w-0 flex-1 cursor-pointer justify-start gap-2 rounded-lg p-2 transition-colors focus-visible:ring-2"
          :class="open ? 'bg-primary/5 ring-primary/50' : 'bg-elevated/40'"
          aria-label="Account menu"
          :title="collapsed ? name : undefined"
          ><UAvatar
            :src="userAvatarUrl(user?.id || '')"
            :alt="name"
            size="sm" />

          <span v-if="!collapsed" class="min-w-0 flex-1 text-left"
            ><span class="block truncate font-medium">{{ name }}</span>
          </span>

          <UIcon
            v-if="!collapsed"
            :name="open ? 'i-lucide-chevron-down' : 'i-lucide-chevron-up'"
            class="text-muted size-4 shrink-0" /></UButton
      ></UDropdownMenu>

      <div class="flex shrink-0 items-center gap-1">
        <UColorModeButton :size="collapsed ? 'xs' : 'sm'" />

        <div class="hidden shrink-0 lg:block">
          <UTooltip
            :text="collapsed ? 'Expand sidebar' : 'Collapse sidebar'"
            :content="{ side: 'top' }"
          >
            <UDashboardSidebarCollapse :size="collapsed ? 'xs' : 'sm'" />
          </UTooltip>
        </div>
      </div>
    </div>
  </div>
</template>
