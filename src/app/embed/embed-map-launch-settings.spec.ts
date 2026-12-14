import { applyEmbedMapSettingsToWidgets } from './embed-map-launch-settings';

describe('applyEmbedMapSettingsToWidgets', () => {
    it('clears incompatible location strategies before applying coordinates', () => {
        const widgets: Record<string, unknown> = {
            'map-field-lat': 'old-latitude',
            'map-field-lon': 'old-longitude',
            'map-field-tract': 'tract',
            'map-field-zipcode': 'postal',
            'map-field-county': 'county',
            'map-field-state': 'state',
            'map-field-country': 'country',
        };

        applyEmbedMapSettingsToWidgets(widgets, {
            location: {
                type: 'coordinates',
                latitudeField: 'Latitude',
                longitudeField: 'Longitude',
            },
        });

        expect(widgets).toEqual(jasmine.objectContaining({
            'map-field-lat': 'Latitude',
            'map-field-lon': 'Longitude',
            'map-field-tract': 'None',
            'map-field-zipcode': 'None',
            'map-field-county': 'None',
            'map-field-state': 'None',
            'map-field-country': 'None',
        }));
    });

    it('maps all stable launch controls to their persisted Map widgets', () => {
        const widgets: Record<string, unknown> = {};

        applyEmbedMapSettingsToWidgets(widgets, {
            location: {
                type: 'county',
                countyField: 'County',
                stateField: 'State',
            },
            background: {
                type: 'offline',
                countries: 'labels-and-borders',
                states: 'borders-only',
                counties: 'hidden',
            },
            network: {
                showNodes: true,
                showLinks: false,
            },
            nodes: {
                collapse: false,
                autoExpandSelected: true,
                transparency: 0.25,
                jitter: -1,
                tooltipField: 'group',
                size: 32,
            },
            links: {
                transparency: 0.5,
                tooltipField: 'distance',
            },
        });

        expect(widgets).toEqual(jasmine.objectContaining({
            'map-field-county': 'County',
            'map-field-state': 'State',
            'map-basemap-show': false,
            'map-satellite-show': false,
            'map-countries-show': true,
            'map-countries-labels-show': true,
            'map-states-show': true,
            'map-states-labels-show': false,
            'map-counties-show': false,
            'map-counties-labels-show': false,
            'map-node-show': true,
            'map-link-show': false,
            'map-collapsing-on': false,
            'map-auto-expand-selected': true,
            'map-node-transparency': 0.25,
            'map-node-jitter': -1,
            'map-node-tooltip-variable': 'group',
            'map-node-size': 32,
            'map-link-transparency': 0.5,
            'map-link-tooltip-variable': 'distance',
        }));
    });

    it('uses one online background and hides the offline administrative layers', () => {
        const widgets: Record<string, unknown> = {
            'map-countries-show': true,
            'map-countries-labels-show': true,
            'map-states-show': true,
            'map-states-labels-show': true,
            'map-counties-show': true,
            'map-counties-labels-show': true,
        };

        applyEmbedMapSettingsToWidgets(widgets, { background: { type: 'satellite' } });

        expect(widgets).toEqual(jasmine.objectContaining({
            'map-basemap-show': false,
            'map-satellite-show': true,
            'map-countries-show': false,
            'map-countries-labels-show': false,
            'map-states-show': false,
            'map-states-labels-show': false,
            'map-counties-show': false,
            'map-counties-labels-show': false,
        }));
    });

    it('leaves settings outside the supplied sections unchanged', () => {
        const widgets: Record<string, unknown> = {
            'default-view': 'table',
            'map-link-show': true,
        };

        applyEmbedMapSettingsToWidgets(widgets, {
            nodes: { size: 40 },
        });

        expect(widgets['default-view']).toBe('table');
        expect(widgets['map-link-show']).toBeTrue();
        expect(widgets['map-node-size']).toBe(40);
    });
});
