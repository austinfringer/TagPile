<script lang="ts">
  import Pill from '../../Pill.svelte';
  import { VERDICT_LABELS, entryPillLabel, type DecisionEntry } from './view';

  let { entry }: { entry: DecisionEntry } = $props();
</script>

<span
  class="verdict {entry.verdict}"
  title={`${VERDICT_LABELS[entry.verdict]}${entry.reason ? `: ${entry.reason}` : ''}`}
>
  <Pill label={entryPillLabel(entry)} accent={entry.verdict === 'applied'} />
</span>

<style lang="scss">
  @use '../../../styles/variables' as *;

  .verdict {
    display: inline-flex;
    border-radius: 999px;
  }

  .uncertain {
    outline: 1px dashed $color-jobs-accent;
    outline-offset: 1px;
  }

  .rejected,
  .refused,
  .invalid {
    opacity: 0.6;
  }
</style>
