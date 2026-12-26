import type { DropdownMenuItem } from "@nuxt/ui";
import { userAvatarUrl } from "#shared/utils/profile";

/** The signed-in person's account menu, the avatar dropdown in the site header. */
export function useAccountMenu() {
  const { clear, user } = useUserSession();

  // Dashboard is in the site header, so it isn't repeated here.
  const accountLinks = computed(() => [
    {
      // Your own profile page, public or private.
      icon: "material-symbols:account-circle",
      label: "Your profile",
      to: "/profile/me",
    },
    {
      icon: "material-symbols:star",
      label: "Liked posters",
      to: "/liked",
    },
    {
      icon: "material-symbols:corporate-fare",
      label: "Organizations",
      to: "/organizations",
    },
    {
      icon: "material-symbols:collections-bookmark",
      label: "Collections",
      to: "/collections",
    },
    {
      icon: "material-symbols:settings",
      label: "Settings",
      to: "/settings",
    },
    ...(user?.value?.role === "admin"
      ? [
          {
            icon: "material-symbols:admin-panel-settings",
            label: "Admin",
            to: "/admin",
          },
        ]
      : []),
  ]);

  const logout = async () => {
    await clear();
    await navigateTo("/");
  };

  const accountMenuItems = computed((): DropdownMenuItem[][] => [
    [
      {
        label: `${user?.value?.givenName} ${user?.value?.familyName}`,
        avatar: {
          src: userAvatarUrl(user?.value?.id ?? ""),
        },
        type: "label",
      },
    ],
    accountLinks.value.slice(0, 4),
    accountLinks.value.slice(4),
    [
      {
        icon: "majesticons:logout",
        label: "Log out",
        onSelect: logout,
      },
    ],
  ]);

  return { accountLinks, accountMenuItems, logout };
}
