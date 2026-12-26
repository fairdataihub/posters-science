/** Upload starts a separate draft; it never appends a file to this single poster. */
export function useNewPosterDraftWarning() {
  const newDraftWarningOpen = ref(false);
  let destination = "";
  let confirmed = false;
  onBeforeRouteLeave((to) => {
    if (confirmed || to.path !== "/share/new") return true;
    destination = to.fullPath;
    newDraftWarningOpen.value = true;

    return false;
  });
  async function confirmNewDraft() {
    confirmed = true;
    newDraftWarningOpen.value = false;
    const failure = await navigateTo(destination);
    if (failure) confirmed = false;
  }

  return { newDraftWarningOpen, confirmNewDraft };
}
