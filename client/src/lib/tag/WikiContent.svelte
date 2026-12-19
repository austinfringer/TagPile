<script lang="ts">
  import TagChip from '../TagChip.svelte';
  import { navigate } from '../router.svelte';
  import { parseWikiMarkdown, type WikiInline, type WikiTagLookup } from './wiki';

  let {
    text,
    lookup,
    class: className = '',
  }: { text: string; lookup: WikiTagLookup; class?: string } = $props();

  const blocks = $derived(parseWikiMarkdown(text, lookup));
</script>

{#snippet renderInlines(inlines: WikiInline[])}
  {#each inlines as node, i (i)}
    {#if node.type === 'text'}
      {node.text}
    {:else if node.type === 'br'}
      <br />
    {:else if node.type === 'strong'}
      <strong>{@render renderInlines(node.children)}</strong>
    {:else if node.type === 'em'}
      <em>{@render renderInlines(node.children)}</em>
    {:else if node.type === 'del'}
      <del>{@render renderInlines(node.children)}</del>
    {:else if node.type === 'code'}
      <code>{node.code}</code>
    {:else if node.type === 'link'}
      <a href={node.href} target="_blank" rel="noopener noreferrer">
        {@render renderInlines(node.label)}
      </a>
    {:else if node.type === 'tag_link'}
      {#if node.tagId !== null}
        {@const targetId = node.tagId}
        <span class="inline-chip">
          <TagChip
            name={node.label}
            color={node.color}
            tagId={targetId}
            onclick={() => navigate(`/tags/${targetId}`)}
          />
        </span>
      {:else}
        <span class="wiki-unresolved">[[{node.label}]]</span>
      {/if}
    {/if}
  {/each}
{/snippet}

{#if blocks.length > 0}
  <div class="wiki-body {className}">
    {#each blocks as block, i (i)}
      {#if block.type === 'heading'}
        {#if block.level === 1}
          <h1>{@render renderInlines(block.inlines)}</h1>
        {:else if block.level === 2}
          <h2>{@render renderInlines(block.inlines)}</h2>
        {:else if block.level === 3}
          <h3>{@render renderInlines(block.inlines)}</h3>
        {:else if block.level === 4}
          <h4>{@render renderInlines(block.inlines)}</h4>
        {:else if block.level === 5}
          <h5>{@render renderInlines(block.inlines)}</h5>
        {:else}
          <h6>{@render renderInlines(block.inlines)}</h6>
        {/if}
      {:else if block.type === 'paragraph'}
        <p>{@render renderInlines(block.inlines)}</p>
      {:else if block.type === 'blockquote'}
        <blockquote>{@render renderInlines(block.inlines)}</blockquote>
      {:else if block.type === 'code_block'}
        <pre><code>{block.code}</code></pre>
      {:else if block.type === 'unordered_list'}
        <ul>
          {#each block.items as item, j (j)}
            <li>{@render renderInlines(item)}</li>
          {/each}
        </ul>
      {:else if block.type === 'ordered_list'}
        <ol>
          {#each block.items as item, j (j)}
            <li>{@render renderInlines(item)}</li>
          {/each}
        </ol>
      {:else if block.type === 'hr'}
        <hr />
      {/if}
    {/each}
  </div>
{/if}

<style lang="scss">
  @use '../../styles/variables' as *;

  .wiki-body {
    display: flex;
    flex-direction: column;
    gap: 8px;
    font-size: 14px;
    line-height: 1.6;
    color: $color-text-strong;

    h1,
    h2,
    h3,
    h4,
    h5,
    h6 {
      margin: 4px 0 0;
      color: $color-text-strong;
    }

    h1 {
      font-size: 18px;
    }

    h2 {
      font-size: 16px;
    }

    h3 {
      font-size: 14px;
    }

    p,
    ul,
    ol,
    blockquote,
    pre {
      margin: 0;
    }

    ul,
    ol {
      padding-left: 20px;
    }

    blockquote {
      padding-left: 10px;
      color: $color-text-dim;
      border-left: 3px solid $color-border;
    }

    code {
      padding: 1px 5px;
      font-family: $font-mono;
      font-size: 12px;
      background: $color-panel-bg;
      border: 0;
      border-radius: 2px;
    }

    pre {
      padding: 10px;
      overflow-x: auto;
      background: $color-panel-bg;
      border: 0;
      border-radius: 2px;

      code {
        padding: 0;
        background: none;
        border: 0;
      }
    }

    a {
      color: $color-jobs-accent;
      text-decoration: underline;
    }

    hr {
      width: 100%;
      border: 0;
      border-top: 1px solid $color-border;
    }
  }

  .inline-chip {
    display: inline-flex;
    vertical-align: middle;
  }

  .wiki-unresolved {
    padding: 0 4px;
    font-family: $font-mono;
    font-size: 12px;
    color: $color-text-dim;
    background: $color-panel-bg;
    border: 0;
    border-radius: 2px;
  }
</style>
