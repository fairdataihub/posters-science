<script setup lang="ts">
/**
 * Worksheet rows left out of a poster import, as a table: the sheet row, the
 * poster, why it was left out (a short label and a sentence on the cause and
 * any fix), and the cell that decided it. Used under an imported sheet and in
 * the popup for a refused one.
 */
defineProps<{
  rows: {
    row: number;
    poster: string;
    why: string;
    explain: string;
    cell: string;
  }[];
}>();
</script>

<template>
  <div
    class="border-default bg-default max-h-[28rem] overflow-y-auto rounded-md border"
  >
    <table
      class="w-full table-fixed text-left text-xs"
      aria-label="Worksheet rows skipped"
    >
      <thead class="bg-elevated text-muted sticky top-0">
        <tr>
          <th scope="col" class="w-12 px-2.5 py-1.5 font-medium">Row</th>

          <th scope="col" class="px-2.5 py-1.5 font-medium">Poster</th>

          <th scope="col" class="w-[40%] px-2.5 py-1.5 font-medium">
            Why it was skipped
          </th>

          <th scope="col" class="w-[22%] px-2.5 py-1.5 font-medium">
            What the worksheet says
          </th>
        </tr>
      </thead>

      <tbody class="divide-default divide-y">
        <!-- Long titles stop at two lines; the reason and cell wrap in full -->
        <tr v-for="row in rows" :key="row.row" class="align-top">
          <td class="text-muted px-2.5 py-1.5 tabular-nums">{{ row.row }}</td>

          <td class="px-2.5 py-1.5" :title="row.poster">
            <span class="line-clamp-2 break-words">{{ row.poster }}</span>
          </td>

          <td class="px-2.5 py-1.5 break-words">
            <span class="font-medium">{{ row.why }}</span>

            <span class="text-muted block">{{ row.explain }}</span>
          </td>

          <td class="text-muted px-2.5 py-1.5 break-words">{{ row.cell }}</td>
        </tr>
      </tbody>
    </table>
  </div>
</template>
