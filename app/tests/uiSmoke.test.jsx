import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import React from 'react';
import { renderToString } from 'react-dom/server';
import App from '../src/App.jsx';
import CommandBar from '../src/components/CommandBar.jsx';
import EditorToolbar from '../src/components/EditorToolbar.jsx';
import GeoServerSheet from '../src/components/GeoServerSheet.jsx';
import SetupPanel from '../src/components/SetupPanel.jsx';
import PlaybackPanel from '../src/components/PlaybackPanel.jsx';
import RunHistory from '../src/components/RunHistory.jsx';
import { buildYosemiteSampleScenario } from '../src/engine/scenarioEditor.js';
import { validateScenarioV2 } from '../src/engine/validation.js';
import { createRunStateV2, tickV2 } from '../src/engine/simulationV2.js';

const yosemiteGeoJson = JSON.parse(
  readFileSync(new URL('../src/data/yosemite-routes.geojson', import.meta.url), 'utf-8')
);

const stripComments = (html) => html.replace(/<!-- -->/g, '');

describe('UI SSR smoke tests', () => {
  it('renders App without throwing (catches shadowed globals and missing imports)', () => {
    const html = stripComments(renderToString(<App />));
    expect(html).not.toContain('Ranger Route');
    expect(html).toContain('Crop DEM');
    expect(html).toContain('Editor');
    expect(html).toContain('Simulation');
    expect(html).toContain('Bases (0)');
    expect(html).toContain('No DEM loaded');
  });

  it('renders GeoServerSheet when open with discovered layers', () => {
    const html = renderToString(
      <GeoServerSheet
        open
        connection={{
          baseUrl: 'http://localhost:8080/geoserver',
          useProxy: true,
          username: '',
          password: '',
          status: 'connected',
          error: null,
        }}
        discoveredLayers={[
          {
            name: 'ops:sector_map',
            title: 'Sector Map',
            hasWms: true,
            hasWcs: false,
            extentLonLat: [10.1, 20.5, 10.4, 20.8],
          },
          {
            name: 'ops:sector_dem',
            title: 'Sector DEM',
            hasWms: true,
            hasWcs: true,
            extentLonLat: [10.1, 20.5, 10.4, 20.8],
          },
        ]}
        wcsAvailable
        selectedVisualName="ops:sector_map"
        selectedDemName="ops:sector_dem"
      />
    );
    expect(html).toContain('GeoServer Connection');
    expect(html).toContain('ops:sector_map');
    expect(html).toContain('ops:sector_dem');
    expect(html).toContain('Active DEM');
  });

  it('renders SetupPanel across bases, routes, and units tabs', () => {
    const sample = buildYosemiteSampleScenario(yosemiteGeoJson);
    const validation = validateScenarioV2(sample, 'wargame');

    const basesHtml = renderToString(
      <SetupPanel activeTab="bases" scenario={sample} scenarioValidation={validation} />
    );
    expect(basesHtml).toContain('Base Diplomacy Matrix');
    expect(basesHtml).toContain('Lower Yosemite Fall');

    const routesHtml = renderToString(
      <SetupPanel activeTab="routes" scenario={sample} scenarioValidation={validation} />
    );
    expect(routesHtml).toContain('Two-way');

    const unitsHtml = renderToString(
      <SetupPanel activeTab="units" scenario={sample} scenarioValidation={validation} />
    );
    expect(unitsHtml).toContain('Ranger Scout');
    expect(unitsHtml).toContain('Heavy Squad');
  });

  it('renders PlaybackPanel and RunHistory with active V2 run state', () => {
    const sample = buildYosemiteSampleScenario(yosemiteGeoJson);
    const validation = validateScenarioV2(sample, 'wargame');
    const state1 = tickV2(
      createRunStateV2({ scenario: sample, mode: 'wargame', seed: 123, runId: 'smoke-1' }),
      null
    );

    const playbackHtml = stripComments(
      renderToString(
        <PlaybackPanel
          runState={state1}
          scenarioValidation={validation}
          isPlaying={false}
          playbackSpeed={5}
          seed={123}
        />
      )
    );
    expect(playbackHtml).toContain('Simulation Clock');
    expect(playbackHtml).toContain('t = 1 s');
    expect(playbackHtml).toContain('Ranger Scout');
    expect(playbackHtml).toContain('Event Log');

    const historyHtml = stripComments(
      renderToString(
        <RunHistory
          history={[
            { label: 'Run #1', snapshot: state1.snapshot, summary: 'In progress (t=1s)' },
          ]}
          activeRunId="smoke-1"
        />
      )
    );
    expect(historyHtml).toContain('Run History (1)');
    expect(historyHtml).toContain('123');
    expect(historyHtml).toContain('Replay');
  });

  it('renders EditorToolbar route drawing modes (Freehand and Waypoints)', () => {
    const sample = buildYosemiteSampleScenario(yosemiteGeoJson);
    const html = stripComments(
      renderToString(
        <EditorToolbar
          activeTool="draw-route"
          bases={sample.bases}
          unitConfigs={sample.unitConfigs}
          routeDraft={{
            fromBaseId: sample.bases[0].id,
            toBaseId: sample.bases[1].id,
            waypoints: [[-119.58, 37.74]],
            terrain: 'ridge',
            oneWay: false,
            drawMode: 'freehand',
          }}
        />
      )
    );
    expect(html).toContain('Freehand');
    expect(html).toContain('Waypoints');
    expect(html).toContain('1 pts');
    expect(html).toContain('Clear');
  });

  it('renders CommandBar Crop DEM button and Cropped badge when a DEM is selected', () => {
    const html = stripComments(
      renderToString(
        <CommandBar
          workspaceMode="editor"
          geoserverConnection={{ baseUrl: 'http://localhost:8080/geoserver', status: 'connected' }}
          discoveredLayers={[{ name: 'world:global_dem', title: 'Global DEM', hasWms: true, hasWcs: true }]}
          selectedVisualKey="geoserver:world:global_dem"
          selectedDemLayerName="world:global_dem"
          demState={{ status: 'loaded', grid: { minElev: 1200, maxElev: 2400 }, error: null, cropped: true }}
          canCropDem
          mode="wargame"
        />
      )
    );
    expect(html).toContain('Crop DEM');
    expect(html).toContain('Cropped');
  });
});
