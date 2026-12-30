<script setup lang="ts">
import WorksheetContactEmail from "~/components/conferences/WorksheetContactEmail.vue";
import SubmissionHoldNotice from "~/components/conferences/SubmissionHoldNotice.vue";
import { parseApiError } from "~/utils/apiError";

/**
 * Contact us from the Review posters spreadsheet: the organizer tells the team
 * what's missing or mapped wrong in their poster data, and which email to
 * reply to. Sending puts the batch on hold for review: it stays on this step
 * with its poster data locked until the team releases it. Opened from the
 * spreadsheet's Contact us button and from the check-in before moving on.
 */
const props = defineProps<{
  bulkJobId: string;
}>();

const open = defineModel<boolean>("open", { required: true });

const emit = defineEmits<{ sent: [heldAt: string] }>();

const toast = useToast();
const { user } = useUserSession();

const message = ref("");
const contactEmail = ref(user.value?.emailAddress ?? "");
const contactConfirmed = ref(false);
/** They read that sending locks the submission (SubmissionHoldNotice). */
const holdAcknowledged = ref(false);
const sending = ref(false);

const MAX_MESSAGE_LENGTH = 2000;

const canSend = computed(
  () =>
    message.value.trim().length > 0 &&
    contactConfirmed.value &&
    holdAcknowledged.value,
);

// Ask again each time the form opens.
watch(open, (isOpen) => {
  if (isOpen) holdAcknowledged.value = false;
});

async function send() {
  if (!canSend.value || sending.value) return;
  sending.value = true;
  try {
    const { heldAt } = await $fetch<{ heldAt: string }>(
      `/api/bulk-poster-submissions/${props.bulkJobId}/review-request`,
      {
        method: "POST",
        body: {
          message: message.value.trim(),
          contactEmail: contactEmail.value.trim(),
        },
      },
    );
    toast.add({
      title: "Message sent",
      description: `We'll review your poster data and email ${contactEmail.value.trim()} within 7 days. It's locked until then.`,
      color: "success",
    });
    message.value = "";
    open.value = false;
    emit("sent", heldAt);
  } catch (error) {
    toast.add({
      title: "Could not send your message",
      description:
        parseApiError(error).statusMessage ?? "Try again in a moment.",
      color: "error",
    });
  } finally {
    sending.value = false;
  }
}
</script>

<template>
  <UModal
    v-model:open="open"
    title="Contact us about your poster data"
    description="Tell us what's missing or wrong, such as details from a file you uploaded that didn't come through. We'll review your posters and email you within 7 days."
    class="max-w-lg"
    :dismissible="!sending"
  >
    <template #body>
      <form class="space-y-4" @submit.prevent="send">
        <UFormField label="What's missing or wrong?" required>
          <UTextarea
            v-model="message"
            :rows="5"
            :maxrows="12"
            :maxlength="MAX_MESSAGE_LENGTH"
            autoresize
            placeholder="e.g. The author affiliations from the file we uploaded are missing on every poster."
            class="w-full"
          />
        </UFormField>

        <WorksheetContactEmail
          v-model:email="contactEmail"
          v-model:confirmed="contactConfirmed"
          help="We'll reply to you here."
        />

        <SubmissionHoldNotice
          v-model:acknowledged="holdAcknowledged"
          description="Sending this locks your poster data until we've looked into it and emailed you, within 7 days: you can't edit it or continue past Review posters until then."
        />
      </form>
    </template>

    <template #footer>
      <div class="flex w-full justify-end gap-2">
        <UButton
          color="neutral"
          variant="outline"
          label="Cancel"
          :disabled="sending"
          @click="open = false"
        />

        <UButton
          icon="i-lucide-send"
          label="Send"
          :loading="sending"
          :disabled="!canSend"
          @click="send"
        />
      </div>
    </template>
  </UModal>
</template>
