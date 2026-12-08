import React, { useEffect, useState } from 'react';

import { logger } from 'storybook/internal/client-logger';
import { StoryCode } from 'storybook/internal/components';
import type { API_StoryEntry, API_TestEntry, StoryId } from 'storybook/internal/types';

import Markdown from 'markdown-to-jsx';
import { addons, useChannel, useParameter, useServiceQuery } from 'storybook/manager-api';
import type { StoryDocsService } from 'storybook/open-service';
import { styled } from 'storybook/theming/emotion';

import { SnippetWarning } from '../../../../addons/docs/src/blocks/components/SnippetWarning.tsx';
import { PARAM_KEY, SNIPPET_RENDERED } from '../../docs-tools/shared.ts';
import { argChanges } from '../../docs-tools/snippetTemplate.ts';
import {
  shouldSkipStoryDocsEmit,
  shouldWaitForServiceSnippet,
} from '../../docs-tools/storyDocsCodePanel.ts';

type Story = API_StoryEntry | API_TestEntry;

export interface DocsParameter {
  disable?: boolean;
  codePanel?: boolean;
  lang?: string;
  description?: { story?: string };
  source?: { code?: string; language?: string; originalSource?: string };
}

interface EmittedSnippet {
  id?: StoryId;
  source?: string;
  language?: string;
  warning?: string;
  previewOnly?: boolean;
}

// What the story-docs service says of a story: how it is drawn, and what its file says of it.
interface ServiceDocs {
  markup?: string;
  warning?: string;
  description?: string;
}

// Whether a story's parameters leave it code to show on its story page.
export const hasStoryCode = (docs: DocsParameter | undefined) =>
  Boolean(docs?.source?.code || docs?.source?.originalSource) &&
  docs?.codePanel !== false &&
  !docs?.disable;

const Description = styled.div(({ theme }) => ({
  padding: '12px 16px',
  borderBottom: `1px solid ${theme.appBorderColor}`,
  color: theme.color.defaultText,
  fontSize: theme.typography.size.s2 - 1,
  lineHeight: '20px',
  '> :first-child': { marginTop: 0 },
  '> :last-child': { marginBottom: 0 },
  p: { margin: '0 0 8px' },
  a: { color: theme.color.secondary },
  code: {
    padding: '1px 4px',
    borderRadius: 3,
    border: `1px solid ${theme.appBorderColor}`,
    fontFamily: theme.typography.fonts.mono,
    fontSize: '0.92em',
  },
}));

const Code = styled(StoryCode)(({ theme }) => ({
  borderBottom: `1px solid ${theme.appBorderColor}`,
}));

// The snippet the preview last emitted for the story: what its renderer made of it while it
// rendered, or the service's with what only the preview has, a `transform` or args the channel
// cannot carry.
function useEmittedSnippet(storyId: StoryId): EmittedSnippet {
  const [emitted, setEmitted] = useState<EmittedSnippet>(() => {
    const last: EmittedSnippet | undefined = addons.getChannel().last(SNIPPET_RENDERED)?.[0];
    return last?.id === storyId ? last : {};
  });
  useChannel(
    {
      [SNIPPET_RENDERED]: (event: EmittedSnippet) => {
        // A slow emit of the story that was open before can arrive after this one opened.
        if (event.id === undefined || event.id === storyId) {
          setEmitted(event);
        }
      },
    },
    [storyId]
  );
  return emitted;
}

function StoryDocsView({ story, service }: { story: Story; service?: ServiceDocs }) {
  const parameter = useParameter<DocsParameter>(PARAM_KEY, {}) ?? {};
  const emitted = useEmittedSnippet(story.id);
  const shown =
    service?.markup !== undefined && !emitted.previewOnly
      ? { source: service.markup, warning: service.warning }
      : emitted;
  const authored = parameter.source?.code;
  // Without a service, nothing but the renderer makes the code, and it may make none.
  const awaited = service && shouldWaitForServiceSnippet(story.parameters, story.prepared);
  const written = awaited ? undefined : parameter.source?.originalSource;
  const code = authored || shown.source || written;
  const warning = authored ? undefined : shown.warning;
  const description = parameter.description?.story ?? service?.description;

  return (
    <>
      {description && (
        <Description lang={parameter.lang} data-testid="story-description">
          {/* Markdown only: the description of a composed Storybook's story is drawn here too. */}
          <Markdown options={{ forceBlock: true, disableParsingRawHTML: true }}>
            {description}
          </Markdown>
        </Description>
      )}
      {code && parameter.codePanel !== false && !parameter.disable && (
        <Code
          code={code}
          // The story's source as written is JavaScript, whatever its markup is written in.
          language={code === written ? 'jsx' : (parameter.source?.language ?? emitted.language)}
          ariaLabel={`Code of ${story.name}`}
          tools={warning?.trim() && <SnippetWarning warning={warning} />}
        />
      )}
    </>
  );
}

function ServiceStoryDocs({ story, service }: { story: Story; service: StoryDocsService }) {
  const componentId = story.id.split('--')[0];

  // Loads only missing story docs: in dev the server's story docs sync to the manager, and a load
  // would extract them again. Static story docs do not sync, so there the manager fetches its own.
  useEffect(() => {
    if (service.queries.storyDocs.get({ id: componentId, scope: 'all' })) {
      return;
    }
    service.queries.storyDocs.loaded({ id: componentId, scope: 'all' }).catch((error: unknown) => {
      logger.debug(`Story docs of ${componentId} unavailable: ${String(error)}`);
    });
  }, [service, componentId]);

  const { data } = useServiceQuery(service.queries.liveSnippet, {
    storyId: story.id,
    ...argChanges({ unmappedArgs: story.args, initialArgs: story.initialArgs }),
  });
  // Only the preview can run a `parameters.docs.source.transform`, so such a story shows the
  // snippet the preview emits.
  const followsService =
    !shouldSkipStoryDocsEmit(story.parameters) && !story.parameters?.__hasSourceTransform;
  const description = service.queries.storyDocs.get({ id: componentId, scope: 'all' })?.stories[
    story.id
  ]?.description;

  return (
    <StoryDocsView
      story={story}
      service={{ ...(followsService && data), ...(description && { description }) }}
    />
  );
}

// What a story's file says of it, and how it is drawn: its description and its code, which stand
// above its controls. `service` is the story-docs service where the server reads the stories;
// without it, and for a story of a composed Storybook, whose story docs are in that Storybook, the
// code is what the story's renderer emits while it renders. Give it a key by story.
export const StoryDocs = ({ story, service }: { story: Story; service?: StoryDocsService }) =>
  service && !story.refId ? (
    <ServiceStoryDocs story={story} service={service} />
  ) : (
    <StoryDocsView story={story} />
  );
