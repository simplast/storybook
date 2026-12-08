import { logger } from 'storybook/internal/client-logger';
import type { CleanupCallback } from 'storybook/internal/csf';
import type { StoryContext } from 'storybook/internal/types';
import { shouldSkipStoryDocsEmit } from '../../../../docs-tools/storyDocsCodePanel.ts';

import { emitTransformCode, getService } from 'storybook/preview-api';

import { argChanges } from '../../../../docs-tools/snippetTemplate.ts';
import { argsReachManager } from './live-snippet.ts';

export { shouldSkipStoryDocsEmit };

// The first render of each version of a story loads its component's story docs; the server keeps
// them current after that. Keyed on the story's parameters, which an args change keeps and a hot
// update replaces.
const loads = new WeakMap<object, Promise<unknown>>();

// The latest emit of each story. Each emit waits for the one before it, so with an async
// `transform` the story page, which shows the last one, ends on the newest args. None is skipped:
// a docs page renders a story with its current and its initial args, and looks each one up.
const emits = new Map<string, Promise<unknown>>();

/**
 * Preview `beforeEach` hook that emits how a story is drawn, its markup, to the docs page and the
 * story page via {@link emitTransformCode}. It runs again on every args change, which fills the
 * story's template with the new args.
 */
export function storyDocsSourceBeforeEach(context: StoryContext): CleanupCallback | void {
  if (!globalThis.FEATURES?.docgenServer) {
    return;
  }
  if (shouldSkipStoryDocsEmit(context.parameters)) {
    return;
  }

  const service = (() => {
    try {
      return getService('core/story-docs', { internal: true });
    } catch {
      return undefined;
    }
  })();
  if (!service) {
    return;
  }

  const storyId = context.id;
  const componentId = storyId.split('--')[0]!;
  let cancelled = false;

  // Do not await story-docs I/O here — story render should start immediately. Cleanup flips
  // `cancelled` so a slow load cannot emit after the story is torn down, then returns the chain
  // so navigation waits for in-flight work to settle.
  const query = service.queries.storyDocs;
  let load = loads.get(context.parameters);
  if (!load) {
    load = query.loaded({ id: componentId, scope: 'all' });
    loads.set(context.parameters, load);
    // A failed load is tried again on the next render.
    load.catch(() => loads.delete(context.parameters));
  }
  const previous = emits.get(storyId);
  const emit: Promise<unknown> = Promise.all([load, previous])
    .then(() => {
      if (cancelled) {
        return;
      }
      const { markup, warning } = service.queries.liveSnippet.get({
        storyId,
        ...argChanges({ unmappedArgs: context.unmappedArgs, initialArgs: context.initialArgs }),
      });
      const source = markup ?? context.parameters?.docs?.source?.originalSource;
      if (source === undefined) {
        return;
      }

      return emitTransformCode(
        source,
        context,
        markup === undefined && warning ? `${warning} Showing the story source instead.` : warning,
        !argsReachManager({ unmappedArgs: context.unmappedArgs, initialArgs: context.initialArgs })
      );
    })
    // The snippet is a nicety; a failed load must not surface as an unhandled rejection
    // that fails the story's play function.
    .catch((error: unknown) => {
      logger.debug(`Story docs snippet for ${storyId} unavailable: ${String(error)}`);
    });
  emits.set(storyId, emit);
  void emit.finally(() => {
    if (emits.get(storyId) === emit) {
      emits.delete(storyId);
    }
  });

  return () => {
    cancelled = true;
    return emit;
  };
}
