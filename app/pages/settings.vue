<script setup lang="ts">
import { z } from "zod";
import type { FormSubmitEvent } from "#ui/types";
import { parseApiError } from "~/utils/apiError";
import {
  PROFILE_AFFILIATION_MAX,
  PROFILE_BIO_MAX,
} from "#shared/utils/profile";
import { isValidOrcidChecksum, orcidUrl } from "#shared/utils/orcid";
import { normalizeOrcid } from "#shared/utils/discoverSearch";
import {
  ORCID_FAILURE_OUTCOMES,
  isOrcidOutcome,
  orcidOutcomeNotice,
} from "#shared/utils/orcidSignIn";
import type { OrcidSuggestions } from "#shared/types/orcidSuggestions";

definePageMeta({
  middleware: ["auth"],
  appShell: true,
});

const { clear } = useUserSession();

const ogImage = `https://kalai.fairdataihub.org/api/generate?title=${encodeURIComponent("Settings - Posters.science")}&description=${encodeURIComponent("Manage your account profile and preferences on Posters.science")}&app=posters-science&org=fairdataihub`;

useSeoMeta({
  title: "Settings",
  description: "Manage your profile, its visibility and your account.",
  ogTitle: "Settings - Posters.science",
  ogDescription:
    "Manage your account profile and preferences on Posters.science.",
  ogImage,
});

const toast = useToast();
const loading = ref(false);
const deleteLoading = ref(false);
const passwordLoading = ref(false);

const { data: userData, refresh: refreshUser } = await useFetch("/api/user");

// Accounts created through ORCID start without a password, so they set one
// rather than change it and have no current password to confirm.
const hasPassword = computed(() => userData.value?.hasPassword ?? true);
const passwordActionLabel = computed(() =>
  hasPassword.value ? "Change password" : "Set password",
);

// The ORCID card holds both kinds of iD. One linked through ORCID sign-in is
// verified, and is shown on the public profile in place of a typed-in one,
// which stays saved but hidden here until the user unlinks.
const linkedOrcid = computed(
  () =>
    userData.value?.linkedAccounts?.find(
      (account) => account.provider === "orcid",
    )?.providerAccountId ?? "",
);
const { available: orcidAvailable, pausedMessage: orcidPausedMessage } =
  useOrcidSignIn();
const unlinkingOrcid = ref(false);

async function unlinkOrcid() {
  unlinkingOrcid.value = true;

  try {
    await $fetch("/api/user/linked-accounts/orcid", { method: "DELETE" });
    await refreshUser();
    // Suggestions now follow the typed iD, if there is one.
    await refreshOrcidSuggestions();

    window.umami?.track("orcid_unlinked");

    toast.add({
      title: "ORCID unlinked",
      description:
        "Your iD is no longer verified. You can verify it again at any time.",
      color: "success",
      icon: "material-symbols:check-circle-outline",
    });
  } catch (error: unknown) {
    console.error(error);

    toast.add({
      title: "Could not unlink ORCID",
      description:
        parseApiError(error).statusMessage ??
        "Please try again in a few moments.",
      color: "error",
      icon: "material-symbols:error",
    });
  } finally {
    unlinkingOrcid.value = false;
  }
}

// The posters the dashboard suggests from the user's iD. The ORCID card points
// to them, and brings them back after "Hide" or "Not me".
const { data: orcidSuggestions, refresh: refreshOrcidSuggestions } =
  useFetch<OrcidSuggestions>("/api/user/orcid-suggestions", {
    server: false,
    lazy: true,
  });
const orcidSuggestionsOff = computed(
  () =>
    !!orcidSuggestions.value &&
    (orcidSuggestions.value.hidden ||
      orcidSuggestions.value.dismissedCount > 0),
);
const restoringSuggestions = ref(false);

async function showSuggestionsAgain() {
  restoringSuggestions.value = true;

  try {
    await $fetch("/api/user/orcid-suggestions", {
      method: "PATCH",
      body: { hidden: false, restoreDismissed: true },
    });
    await refreshOrcidSuggestions();

    window.umami?.track("orcid_suggestions_shown", { source: "settings" });

    toast.add({
      title: "Suggestions are back",
      description: "They're in the Published tab of your dashboard.",
      color: "success",
      icon: "material-symbols:check-circle-outline",
    });
  } catch (error: unknown) {
    toast.add({
      title: "Could not show the suggestions",
      description:
        parseApiError(error).statusMessage ??
        "Please try again in a few moments.",
      color: "error",
      icon: "material-symbols:error",
    });
  } finally {
    restoringSuggestions.value = false;
  }
}

const route = useRoute();
const router = useRouter();

// The open section follows the URL hash, so other pages can link to one.
const sections = [
  { id: "profile-details", label: "Profile details" },
  { id: "orcid", label: "ORCID connection" },
  { id: "visibility", label: "Visibility" },
  { id: "account", label: "Account" },
  { id: "delete-account", label: "Delete account" },
];

const activeSection = ref("profile-details");
const settingsContent = ref<HTMLElement | null>(null);
let scrollContainer: HTMLElement | null = null;
let resizeObserver: ResizeObserver | undefined;
let scrollFrame = 0;
function updateActiveSection() {
  if (!scrollContainer) return;
  const top = scrollContainer.getBoundingClientRect().top + 32;
  let current = sections[0]!.id;
  for (const section of sections) {
    const element = document.getElementById(section.id);
    if (element && element.getBoundingClientRect().top <= top)
      current = section.id;
  }
  if (
    scrollContainer.scrollTop > 0 &&
    scrollContainer.scrollTop + scrollContainer.clientHeight >=
      scrollContainer.scrollHeight - 2
  )
    current = sections.at(-1)!.id;
  activeSection.value = current;
}
function onSettingsScroll() {
  cancelAnimationFrame(scrollFrame);
  scrollFrame = requestAnimationFrame(updateActiveSection);
}
async function openHash(hash: string) {
  if (!import.meta.client) return;
  const id = hash.slice(1);
  if (!sections.some((section) => section.id === id)) return;
  activeSection.value = id;
  await nextTick();
  document
    .getElementById(id)
    ?.scrollIntoView({ behavior: "smooth", block: "start" });
}
watch(() => route.hash, openHash);
onMounted(() => {
  scrollContainer =
    settingsContent.value?.closest<HTMLElement>("[data-slot=body]") ?? null;
  scrollContainer?.addEventListener("scroll", onSettingsScroll, {
    passive: true,
  });
  resizeObserver = new ResizeObserver(onSettingsScroll);
  if (settingsContent.value) resizeObserver.observe(settingsContent.value);
  updateActiveSection();
});
onBeforeUnmount(() => {
  scrollContainer?.removeEventListener("scroll", onSettingsScroll);
  resizeObserver?.disconnect();
  cancelAnimationFrame(scrollFrame);
});

onMounted(async () => {
  void openHash(route.hash);

  // GET /api/auth/orcid sends people back here with ?orcid=<outcome> after
  // linking.

  const outcome = route.query.orcid;

  if (!isOrcidOutcome(outcome)) return;

  if (outcome === "linked") {
    window.umami?.track("orcid_linked");

    toast.add({
      title: "ORCID iD verified",
      description: "It's now on your profile, and you can sign in with ORCID.",
      color: "success",
      icon: "material-symbols:check-circle-outline",
    });
  } else {
    const notice = orcidOutcomeNotice(outcome, orcidPausedMessage.value);

    if (ORCID_FAILURE_OUTCOMES.includes(outcome)) {
      window.umami?.track("orcid_signin_failed", { reason: outcome });
    }

    if (notice) {
      toast.add({
        ...notice,
        color: outcome === "cancelled" ? "info" : "warning",
        icon: "i-simple-icons-orcid",
      });
    }
  }

  // Drop the code so a reload doesn't show or count it again.
  const { orcid: _orcid, ...query } = route.query;

  await router.replace({ query, hash: route.hash });
});

const passwordSchema = z
  .object({
    currentPassword: z.string().trim(),
    newPassword: z
      .string()
      .trim()
      .min(12, "Must be at least 12 characters")
      .max(128, "Must be at most 128 characters"),
    confirmPassword: z
      .string()
      .trim()
      .min(12, "Must be at least 12 characters")
      .max(128, "Must be at most 128 characters"),
  })
  .refine((d) => d.newPassword === d.confirmPassword, {
    message: "Passwords do not match",
    path: ["confirmPassword"],
  })
  .refine((d) => !hasPassword.value || d.currentPassword.length >= 8, {
    message: "Must be at least 8 characters",
    path: ["currentPassword"],
  });

type PasswordSchema = z.output<typeof passwordSchema>;

const passwordState = reactive<PasswordSchema>({
  currentPassword: "",
  newPassword: "",
  confirmPassword: "",
});

async function onChangePassword(event: FormSubmitEvent<PasswordSchema>) {
  passwordLoading.value = true;
  try {
    await $fetch("/api/user/password", {
      method: "PATCH",
      body: {
        currentPassword: hasPassword.value
          ? event.data.currentPassword
          : undefined,
        newPassword: event.data.newPassword,
      },
    });

    toast.add({
      title: hasPassword.value ? "Password changed" : "Password set",
      description:
        "Your password has been saved. Please log in with your new password.",
      color: "success",
      icon: "i-heroicons-check-circle",
    });

    passwordState.currentPassword = "";
    passwordState.newPassword = "";
    passwordState.confirmPassword = "";

    // logout after password change to clear session and redirect to login page
    await logout();
  } catch (err: unknown) {
    const message =
      parseApiError(err).statusMessage ?? "Failed to save password";
    toast.add({
      title: hasPassword.value
        ? "Change password failed"
        : "Set password failed",
      description: message,
      color: "error",
      icon: "i-heroicons-exclamation-circle",
    });
  } finally {
    passwordLoading.value = false;
  }
}

const logout = async () => {
  clear();
  await navigateTo("/login");
};

async function onDeleteAccount() {
  toast.add({
    title: "Unavailable",
    description:
      "Account deletion is not available yet. Please contact us using the contact form if you wish to delete your account.",
    color: "info",
    icon: "i-heroicons-information-circle",
  });

  return;

  // deleteLoading.value = true;
  // try {
  //   await $fetch("/api/user", { method: "DELETE" });
  //   toast.add({
  //     title: "Account deleted",
  //     color: "success",
  //     icon: "i-heroicons-check-circle",
  //   });

  //   // logout after account deletion to clear session and redirect to login page
  //   await logout();
  // } catch (err: unknown) {
  //   const message =
  //     err && typeof err === "object" && "data" in err
  //       ? (err as { data?: { statusMessage?: string } }).data?.statusMessage
  //       : "Failed to delete account";
  //   toast.add({
  //     title: "Delete failed",
  //     description: message,
  //     color: "error",
  //     icon: "i-heroicons-exclamation-circle",
  //   });
  // } finally {
  //   deleteLoading.value = false;
  // }
}

const schema = z.object({
  givenName: z.string().trim().min(1, "Enter your first name"),
  familyName: z.string().trim().min(1, "Enter your last name"),
  affiliation: z
    .string()
    .trim()
    .max(
      PROFILE_AFFILIATION_MAX,
      `Must be at most ${PROFILE_AFFILIATION_MAX} characters`,
    ),
  bio: z
    .string()
    .trim()
    .max(PROFILE_BIO_MAX, `Must be at most ${PROFILE_BIO_MAX} characters`),
});

type Schema = z.output<typeof schema>;

const state = reactive<Schema>({
  givenName: "",
  familyName: "",
  affiliation: "",
  bio: "",
});

// Each field is reset only when its saved value changes, so saving the ORCID
// card or a profile switch doesn't wipe unsaved edits in this form.
watch(
  [
    () => userData.value?.givenName,
    () => userData.value?.familyName,
    () => userData.value?.affiliation,
    () => userData.value?.bio,
  ],
  ([givenName, familyName, affiliation, bio]) => {
    state.givenName = givenName ?? "";
    state.familyName = familyName ?? "";
    state.affiliation = affiliation ?? "";
    state.bio = bio ?? "";
  },
  { immediate: true },
);

// An iD typed in by the user, saved on its own from the ORCID card. Format
// and checksum only here; the server also checks ORCID has a record of it.
const orcidSchema = z.object({
  orcid: z
    .string()
    .trim()
    .refine(
      (value) => !value || isValidOrcidChecksum(value),
      "Enter a valid ORCID iD, such as 0000-0002-1825-0097 or its orcid.org link",
    ),
});

type OrcidSchema = z.output<typeof orcidSchema>;

const orcidState = reactive<OrcidSchema>({ orcid: "" });
const savedTypedOrcid = computed(() => userData.value?.orcid ?? "");
const orcidSaving = ref(false);

// Unset rather than "", which UFormField
// would read as `error: true` and outline the field without a message.
const orcidServerError = ref<string>();

watch(
  savedTypedOrcid,
  (orcid) => {
    orcidState.orcid = orcid;
  },
  { immediate: true },
);

watch(
  () => orcidState.orcid,
  () => {
    orcidServerError.value = undefined;
  },
);

const orcidChanged = computed(
  () => orcidState.orcid.trim() !== savedTypedOrcid.value,
);

// Link to the record for the iD in the field, so the user can check it's theirs.
const orcidRecordUrl = computed(() =>
  isValidOrcidChecksum(orcidState.orcid)
    ? orcidUrl(normalizeOrcid(orcidState.orcid))
    : "",
);

const orcidCardDescription = computed(() => {
  if (linkedOrcid.value) {
    return "Verified by signing in to ORCID. It's shown on your public profile, and you can sign in here with ORCID.";
  }

  if (!orcidAvailable.value) {
    return "Shown on your public profile with a link to your ORCID record.";
  }

  return savedTypedOrcid.value
    ? "You entered this iD yourself. It's shown on your public profile, but it isn't verified until you confirm it with ORCID."
    : "Shown on your public profile with a link to your ORCID record. Type it in, or sign in to ORCID to add it verified.";
});

async function saveTypedOrcid(event: FormSubmitEvent<OrcidSchema>) {
  orcidSaving.value = true;

  try {
    await $fetch("/api/user", {
      method: "PATCH",
      body: { orcid: event.data.orcid },
    });
    await refreshUser();
    // A new typed iD can change the suggested posters.
    await refreshOrcidSuggestions();

    toast.add({
      title: event.data.orcid ? "ORCID iD saved" : "ORCID iD removed",
      color: "success",
      icon: "i-heroicons-check-circle",
    });
  } catch (err: unknown) {
    const { statusMessage, reason } = parseApiError(err);
    const message = statusMessage ?? "Failed to save your ORCID iD";

    // A bad or unknown ORCID iD belongs under its field.
    if (reason?.startsWith("orcid_")) {
      orcidServerError.value = message;
    }

    toast.add({
      title: "Update failed",
      description: message,
      color: "error",
      icon: "i-heroicons-exclamation-circle",
    });
  } finally {
    orcidSaving.value = false;
  }
}

// Public profile. Opt-in, and the address is created the first time it is
// turned on.
const publicSaving = ref(false);

async function setProfilePublic(profilePublic: boolean) {
  publicSaving.value = true;
  try {
    await $fetch("/api/user", {
      method: "PATCH",
      body: { profilePublic },
    });
    await refreshUser();
    toast.add({
      title: profilePublic
        ? "Your profile is public"
        : "Your profile is private",
      color: "success",
      icon: "i-heroicons-check-circle",
    });
  } catch (err: unknown) {
    toast.add({
      title: "Update failed",
      description:
        parseApiError(err).statusMessage ?? "Failed to update your profile",
      color: "error",
      icon: "i-heroicons-exclamation-circle",
    });
  } finally {
    publicSaving.value = false;
  }
}

// Liked posters on the public profile. Opt-in and independent of whether the
// profile is public, so it can be set up before the profile goes live.
const showLikesSaving = ref(false);

async function setShowLikes(profileShowLikes: boolean) {
  showLikesSaving.value = true;
  try {
    await $fetch("/api/user", {
      method: "PATCH",
      body: { profileShowLikes },
    });
    await refreshUser();
    toast.add({
      title: profileShowLikes
        ? "Liked posters are shown on your profile"
        : "Liked posters are hidden from your profile",
      color: "success",
      icon: "i-heroicons-check-circle",
    });
  } catch (err: unknown) {
    toast.add({
      title: "Update failed",
      description:
        parseApiError(err).statusMessage ?? "Failed to update your profile",
      color: "error",
      icon: "i-heroicons-exclamation-circle",
    });
  } finally {
    showLikesSaving.value = false;
  }
}

const requestUrl = useRequestURL();
const publicProfileUrl = computed(() => {
  const path = userData.value?.profilePath;

  return path ? `${requestUrl.origin}${path}` : "";
});

async function copyProfileLink() {
  try {
    await navigator.clipboard.writeText(publicProfileUrl.value);
    toast.add({
      title: "Profile link copied",
      color: "success",
      icon: "i-heroicons-check-circle",
    });
  } catch {
    toast.add({
      title: "Could not copy the link",
      color: "error",
      icon: "i-heroicons-exclamation-circle",
    });
  }
}

async function onSubmit(event: FormSubmitEvent<Schema>) {
  const body = {
    givenName: event.data.givenName,
    familyName: event.data.familyName,
    affiliation: event.data.affiliation,
    bio: event.data.bio,
  };

  loading.value = true;
  try {
    await $fetch("/api/user", {
      method: "PATCH",
      body,
    });
    await refreshUser();
    toast.add({
      title: "Profile updated",
      color: "success",
      icon: "i-heroicons-check-circle",
    });
  } catch (err: unknown) {
    toast.add({
      title: "Update failed",
      description:
        parseApiError(err).statusMessage ?? "Failed to update profile",
      color: "error",
      icon: "i-heroicons-exclamation-circle",
    });
  } finally {
    loading.value = false;
  }
}
</script>

<template>
  <DashboardPage
    title="Settings"
    description="What your profile shows, who can see it, and your account."
  >
    <div
      ref="settingsContent"
      class="mx-auto grid w-full max-w-(--ui-container) gap-6 lg:grid-cols-[12rem_minmax(0,1fr)] lg:gap-8"
    >
      <aside class="self-start lg:sticky lg:top-4">
        <details class="border-default rounded-lg border p-3 lg:hidden">
          <summary class="cursor-pointer text-sm font-medium">
            On this page
          </summary>

          <nav aria-label="Settings contents" class="mt-3 flex flex-wrap gap-3">
            <NuxtLink
              v-for="section in sections"
              :key="section.id"
              :to="{ hash: `#${section.id}` }"
              class="text-primary text-sm"
              @click="route.hash === `#${section.id}` && openHash(route.hash)"
              >{{ section.label }}</NuxtLink
            >
          </nav>
        </details>

        <div class="hidden lg:block">
          <h2 class="mb-3 text-sm font-semibold">On this page</h2>

          <nav
            aria-label="Settings contents"
            class="border-default flex flex-col border-s"
          >
            <NuxtLink
              v-for="section in sections"
              :key="section.id"
              :to="{ hash: `#${section.id}` }"
              :aria-current="
                activeSection === section.id ? 'location' : undefined
              "
              class="-ms-px border-s-2 px-4 py-2 text-sm transition-colors"
              :class="
                activeSection === section.id
                  ? 'border-primary text-primary font-medium'
                  : 'text-muted hover:text-primary border-transparent'
              "
              @click="route.hash === `#${section.id}` && openHash(route.hash)"
              >{{ section.label }}</NuxtLink
            >
          </nav>
        </div>
      </aside>

      <div class="min-w-0 space-y-8 pb-[60vh]">
        <section id="profile-details" class="scroll-mt-4 space-y-4">
          <div>
            <h2 class="text-lg font-semibold">Profile details</h2>

            <p class="text-muted text-sm">
              Shown on your profile to anyone who can see it.
            </p>
          </div>

          <UCard>
            <UForm
              :schema="schema"
              :state="state"
              class="space-y-6"
              @submit="onSubmit"
            >
              <div class="grid grid-cols-1 gap-6 md:grid-cols-2">
                <UFormField label="First name" name="givenName" required>
                  <UInput
                    v-model="state.givenName"
                    type="text"
                    placeholder="e.g. Jane"
                  />
                </UFormField>

                <UFormField label="Last name" name="familyName" required>
                  <UInput
                    v-model="state.familyName"
                    type="text"
                    placeholder="e.g. Smith"
                  />
                </UFormField>

                <UFormField
                  label="Affiliation"
                  name="affiliation"
                  class="md:col-span-2"
                >
                  <UInput
                    v-model="state.affiliation"
                    type="text"
                    placeholder="e.g. University of California San Diego"
                    :maxlength="PROFILE_AFFILIATION_MAX"
                    class="w-full"
                  />
                </UFormField>

                <UFormField
                  label="Bio"
                  name="bio"
                  class="md:col-span-2"
                  :help="`${state.bio.length}/${PROFILE_BIO_MAX} characters.`"
                >
                  <UTextarea
                    v-model="state.bio"
                    placeholder="A sentence or two about your research"
                    :maxlength="PROFILE_BIO_MAX"
                    :rows="3"
                    autoresize
                    class="w-full"
                  />
                </UFormField>
              </div>

              <div class="flex items-center justify-between gap-4">
                <UButton type="submit" :loading="loading" color="primary">
                  Save changes
                </UButton>

                <p class="text-sm text-gray-500 dark:text-gray-400">
                  Last updated:
                  {{
                    userData?.updated
                      ? new Date(userData.updated).toLocaleString()
                      : "-"
                  }}
                </p>
              </div>
            </UForm>
          </UCard>

          <!-- ORCID iD: verified through ORCID sign-in, or typed in -->
          <UCard id="orcid">
            <div class="flex flex-wrap items-center gap-2">
              <h3 class="font-semibold">ORCID iD</h3>

              <UBadge
                v-if="linkedOrcid"
                color="success"
                variant="subtle"
                icon="i-heroicons-check-badge"
                label="Verified"
              />

              <!-- Only when there's a way to verify it. -->
              <UBadge
                v-else-if="savedTypedOrcid && orcidAvailable"
                color="neutral"
                variant="subtle"
                icon="i-heroicons-pencil-square"
                label="Not verified"
              />
            </div>

            <p class="text-muted mt-1 text-sm">
              {{ orcidCardDescription }}
            </p>

            <div
              v-if="linkedOrcid"
              class="mt-4 flex flex-wrap items-center gap-3"
            >
              <ProfileOrcidBadge :orcid="linkedOrcid" />

              <UTooltip
                text="Set a password first, so you can still sign in after unlinking."
                :disabled="hasPassword"
              >
                <UButton
                  color="neutral"
                  variant="outline"
                  label="Unlink"
                  :loading="unlinkingOrcid"
                  :disabled="!hasPassword"
                  @click="unlinkOrcid"
                />
              </UTooltip>
            </div>

            <template v-else>
              <UForm
                :schema="orcidSchema"
                :state="orcidState"
                class="mt-4"
                @submit="saveTypedOrcid"
              >
                <!-- Checked as the user types, not only after leaving the
                       field, so a bad iD gets its message while the focus
                       ring would otherwise look like an error border. -->
                <UFormField
                  v-slot="{ error }"
                  label="Your iD"
                  name="orcid"
                  :error="orcidServerError"
                  eager-validation
                  :validate-on-input-delay="500"
                >
                  <div class="flex flex-wrap items-start gap-2">
                    <UInput
                      v-model="orcidState.orcid"
                      type="text"
                      placeholder="0000-0002-1825-0097"
                      autocomplete="off"
                      spellcheck="false"
                      class="w-full max-w-sm"
                      :ui="{ trailing: 'pe-1' }"
                    >
                      <template #leading>
                        <UIcon
                          name="i-simple-icons-orcid"
                          class="size-5 text-[#A6CE39]"
                        />
                      </template>

                      <template v-if="error" #trailing>
                        <UIcon
                          name="i-heroicons-exclamation-circle"
                          class="text-error me-1.5 size-5"
                        />
                      </template>

                      <template v-else-if="orcidRecordUrl" #trailing>
                        <UTooltip text="Open this iD on orcid.org">
                          <UButton
                            :to="orcidRecordUrl"
                            target="_blank"
                            color="neutral"
                            variant="link"
                            size="sm"
                            icon="i-heroicons-arrow-top-right-on-square"
                            aria-label="Open this iD on orcid.org"
                          />
                        </UTooltip>
                      </template>
                    </UInput>

                    <UButton
                      type="submit"
                      color="primary"
                      label="Save"
                      :loading="orcidSaving"
                      :disabled="!orcidChanged"
                    />
                  </div>
                </UFormField>
              </UForm>

              <div
                v-if="orcidAvailable"
                class="border-default mt-4 flex flex-col gap-3 border-t pt-4 sm:flex-row sm:items-center sm:justify-between"
              >
                <div>
                  <p class="text-sm font-medium">
                    {{
                      savedTypedOrcid
                        ? "Verify your iD"
                        : "Add a verified iD instead"
                    }}
                  </p>

                  <p class="text-muted text-sm">
                    Sign in to ORCID to confirm the iD is yours. The verified iD
                    replaces a typed one on your public profile, and you can
                    then sign in here with ORCID.
                  </p>
                </div>

                <div class="shrink-0">
                  <AuthOrcidButton
                    intent="link"
                    source="link"
                    label="Verify with ORCID"
                    redirect="/settings"
                  />
                </div>
              </div>
            </template>

            <div
              v-if="orcidSuggestions?.orcid"
              id="suggested-posters"
              class="border-default mt-4 border-t pt-4"
            >
              <h3 class="text-sm font-medium">Suggested posters</h3>

              <p class="text-muted mt-1 text-sm">
                <template v-if="orcidSuggestions.hidden">
                  Suggested posters are hidden on your dashboard.
                </template>

                <template
                  v-else-if="
                    orcidSuggestions.source === 'typed' &&
                    orcidSuggestions.total > 0
                  "
                >
                  {{
                    orcidSuggestions.total === 1
                      ? "1 auto-indexed poster lists"
                      : `${orcidSuggestions.total.toLocaleString()} auto-indexed posters list`
                  }}
                  the iD you typed for one of their authors. Verify it with
                  ORCID to see them on your dashboard and claim the ones you
                  authored.
                </template>

                <template v-else-if="orcidSuggestions.source === 'typed'">
                  Once you verify your iD with ORCID, auto-indexed posters that
                  list it are suggested on your dashboard.
                </template>

                <template v-else-if="orcidSuggestions.total > 0">
                  {{
                    orcidSuggestions.total === 1
                      ? "1 auto-indexed poster lists"
                      : `${orcidSuggestions.total.toLocaleString()} auto-indexed posters list`
                  }}
                  your verified iD for one of their authors. Claim the ones you
                  authored from your dashboard.
                </template>

                <template v-else>
                  Auto-indexed posters that list your verified iD appear in the
                  Suggested tab of your dashboard. None are waiting right now.
                </template>

                <template
                  v-if="
                    !orcidSuggestions.hidden &&
                    orcidSuggestions.dismissedCount > 0
                  "
                >
                  You marked
                  {{
                    orcidSuggestions.dismissedCount === 1
                      ? "1 poster"
                      : `${orcidSuggestions.dismissedCount} posters`
                  }}
                  as not yours.
                </template>
              </p>

              <div class="mt-3 flex flex-wrap items-center gap-3">
                <UButton
                  v-if="
                    orcidSuggestions.source === 'linked' &&
                    !orcidSuggestions.hidden &&
                    orcidSuggestions.total > 0
                  "
                  to="/dashboard?tab=suggested"
                  color="neutral"
                  variant="outline"
                  trailing-icon="i-lucide-arrow-right"
                  label="Review on your dashboard"
                />

                <UButton
                  v-if="orcidSuggestionsOff"
                  color="neutral"
                  variant="outline"
                  icon="i-lucide-eye"
                  label="Show them again"
                  :loading="restoringSuggestions"
                  @click="showSuggestionsAgain"
                />
              </div>
            </div>
          </UCard>
        </section>

        <section id="visibility" class="scroll-mt-4 space-y-4">
          <div>
            <h2 class="text-lg font-semibold">Visibility</h2>

            <p class="text-muted text-sm">
              Who can see your profile. Drafts stay private on your dashboard,
              and your email address is never shown.
            </p>
          </div>

          <UCard>
            <USwitch
              :model-value="userData?.profilePublic ?? false"
              :loading="publicSaving"
              :disabled="publicSaving"
              label="Public profile"
              :description="
                userData?.profilePublic
                  ? 'Anyone with the link can see your profile details and the posters you have published and claimed.'
                  : 'Only you can see your profile. Turn this on to share a page with your profile details and the posters you have published and claimed.'
              "
              @update:model-value="setProfilePublic"
            />

            <div
              v-if="userData?.profilePublic && userData.profilePath"
              class="mt-4 flex flex-wrap items-center gap-2"
            >
              <code
                class="rounded bg-gray-100 px-2 py-1 text-sm break-all dark:bg-gray-800"
              >
                {{ publicProfileUrl }}
              </code>

              <UButton
                size="sm"
                color="neutral"
                variant="outline"
                icon="i-lucide-link"
                @click="copyProfileLink"
              >
                Copy link
              </UButton>

              <UButton
                :to="userData.profilePath"
                size="sm"
                color="neutral"
                variant="outline"
                icon="i-heroicons-arrow-top-right-on-square"
              >
                View your profile
              </UButton>
            </div>

            <div v-else class="mt-4">
              <UButton
                to="/profile/me"
                size="sm"
                color="neutral"
                variant="outline"
                icon="i-heroicons-eye"
              >
                Preview your profile
              </UButton>
            </div>

            <USeparator class="my-4" />

            <USwitch
              :model-value="userData?.profileShowLikes ?? false"
              :loading="showLikesSaving"
              :disabled="showLikesSaving"
              label="Show liked posters"
              :description="
                userData?.profilePublic
                  ? 'Adds a Liked tab to your profile that anyone with the link can see.'
                  : 'Adds a Liked tab to your profile once you make it public.'
              "
              @update:model-value="setShowLikes"
            />
          </UCard>
        </section>

        <section id="account" class="scroll-mt-4 space-y-4">
          <div>
            <h2 class="text-lg font-semibold">Account</h2>

            <p class="text-muted text-sm">Only you can see these.</p>
          </div>

          <UCard>
            <div class="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div>
                <label
                  class="block text-sm font-medium text-gray-700 dark:text-gray-300"
                >
                  Email Address
                </label>

                <p class="mt-1 text-gray-900 dark:text-white">
                  {{ userData?.emailAddress }}
                </p>
              </div>

              <div>
                <label
                  class="block text-sm font-medium text-gray-700 dark:text-gray-300"
                >
                  Account created
                </label>

                <p class="mt-1 text-gray-900 dark:text-white">
                  {{
                    userData?.created
                      ? new Date(userData.created).toLocaleDateString()
                      : "-"
                  }}
                </p>
              </div>
            </div>

            <USeparator class="my-4" />

            <div>
              <UModal
                :title="passwordActionLabel"
                :description="
                  hasPassword
                    ? 'Update your account password'
                    : 'Add a password so you can also log in with your email address'
                "
              >
                <UButton
                  color="primary"
                  variant="solid"
                  :label="passwordActionLabel"
                  icon="i-heroicons-key"
                />

                <template #body>
                  <UForm
                    :schema="passwordSchema"
                    :state="passwordState"
                    class="space-y-4"
                    @submit="onChangePassword"
                  >
                    <UFormField
                      v-if="hasPassword"
                      label="Current password"
                      name="currentPassword"
                    >
                      <UInput
                        v-model="passwordState.currentPassword"
                        type="password"
                        placeholder="Enter current password"
                      />
                    </UFormField>

                    <UFormField label="New password" name="newPassword">
                      <UInput
                        v-model="passwordState.newPassword"
                        type="password"
                        placeholder="Enter new password"
                      />
                    </UFormField>

                    <UFormField
                      label="Confirm new password"
                      name="confirmPassword"
                    >
                      <UInput
                        v-model="passwordState.confirmPassword"
                        type="password"
                        placeholder="Confirm new password"
                      />
                    </UFormField>
                  </UForm>
                </template>

                <template #footer="{ close }">
                  <div class="flex w-full items-center justify-between gap-3">
                    <UButton
                      color="neutral"
                      variant="subtle"
                      label="Cancel"
                      @click="close"
                    />

                    <UButton
                      color="primary"
                      variant="solid"
                      :label="passwordActionLabel"
                      icon="i-heroicons-key"
                      :loading="passwordLoading"
                      @click="
                        (e: Event) =>
                          onChangePassword({
                            data: passwordState,
                          } as FormSubmitEvent<PasswordSchema>)
                      "
                    />
                  </div>
                </template>
              </UModal>
            </div>
          </UCard>

          <UCard :ui="{ root: 'ring-error/40' }">
            <div
              class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"
            >
              <div>
                <h3
                  id="delete-account"
                  class="text-error scroll-mt-4 font-semibold"
                >
                  Delete account
                </h3>

                <p class="text-muted text-sm">
                  Permanently delete your account and everything in it.
                </p>
              </div>

              <UModal
                title="Delete account"
                description="Delete profile and all associated data"
              >
                <UTooltip
                  text="This function is not yet available. Please contact us using the contact form if you wish to delete your account."
                >
                  <UButton
                    color="error"
                    variant="soft"
                    label="Delete account"
                    disabled
                    icon="i-heroicons-trash"
                  />
                </UTooltip>

                <template #body>
                  <p class="font-medium text-red-500">
                    This action is permanent and cannot be undone. All your data
                    will be deleted. There is no recovery from this!
                  </p>
                </template>

                <template #footer="{ close }">
                  <div class="flex w-full items-center justify-between gap-3">
                    <UButton
                      color="neutral"
                      variant="subtle"
                      label="Cancel"
                      @click="close"
                    />

                    <UButton
                      color="error"
                      variant="solid"
                      label="Delete account"
                      icon="i-heroicons-trash"
                      :loading="deleteLoading"
                      disabled
                      @click="onDeleteAccount"
                    />
                  </div>
                </template>
              </UModal>
            </div>
          </UCard>
        </section>
      </div>
    </div>
  </DashboardPage>
</template>
