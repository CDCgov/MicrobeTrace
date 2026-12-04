import { EmbedMapAdminLayerMode, EmbedMapSettingsV1 } from './embed-handoff.types';

export type EmbedMapWidgetState = Record<string, unknown>;

const LOCATION_WIDGETS = [
    'map-field-lat',
    'map-field-lon',
    'map-field-tract',
    'map-field-zipcode',
    'map-field-county',
    'map-field-state',
    'map-field-country',
] as const;

function applyAdminLayerMode(
    widgets: EmbedMapWidgetState,
    layer: 'countries' | 'states' | 'counties',
    mode: EmbedMapAdminLayerMode
): void {
    widgets[`map-${layer}-show`] = mode !== 'hidden';
    widgets[`map-${layer}-labels-show`] = mode === 'labels-and-borders';
}

function hideAdministrativeLayers(widgets: EmbedMapWidgetState): void {
    (['countries', 'states', 'counties'] as const).forEach(layer => {
        applyAdminLayerMode(widgets, layer, 'hidden');
    });
}

export function applyEmbedMapSettingsToWidgets(
    widgets: EmbedMapWidgetState,
    settings: EmbedMapSettingsV1
): void {
    if (settings.location) {
        LOCATION_WIDGETS.forEach(widget => {
            widgets[widget] = 'None';
        });

        switch (settings.location.type) {
            case 'coordinates':
                widgets['map-field-lat'] = settings.location.latitudeField;
                widgets['map-field-lon'] = settings.location.longitudeField;
                break;
            case 'census-tract':
                widgets['map-field-tract'] = settings.location.field;
                break;
            case 'postal-code':
                widgets['map-field-zipcode'] = settings.location.field;
                break;
            case 'county':
                widgets['map-field-county'] = settings.location.countyField;
                widgets['map-field-state'] = settings.location.stateField;
                break;
            case 'state':
                widgets['map-field-state'] = settings.location.field;
                break;
            case 'country':
                widgets['map-field-country'] = settings.location.field;
                break;
            case 'none':
                break;
        }
    }

    if (settings.background) {
        switch (settings.background.type) {
            case 'vector':
                widgets['map-basemap-show'] = true;
                widgets['map-satellite-show'] = false;
                hideAdministrativeLayers(widgets);
                break;
            case 'satellite':
                widgets['map-basemap-show'] = false;
                widgets['map-satellite-show'] = true;
                hideAdministrativeLayers(widgets);
                break;
            case 'none':
                widgets['map-basemap-show'] = false;
                widgets['map-satellite-show'] = false;
                hideAdministrativeLayers(widgets);
                break;
            case 'offline':
                widgets['map-basemap-show'] = false;
                widgets['map-satellite-show'] = false;
                if (settings.background.countries) {
                    applyAdminLayerMode(widgets, 'countries', settings.background.countries);
                }
                if (settings.background.states) {
                    applyAdminLayerMode(widgets, 'states', settings.background.states);
                }
                if (settings.background.counties) {
                    applyAdminLayerMode(widgets, 'counties', settings.background.counties);
                }
                break;
        }
    }

    if (settings.network) {
        if (typeof settings.network.showNodes === 'boolean') {
            widgets['map-node-show'] = settings.network.showNodes;
        }
        if (typeof settings.network.showLinks === 'boolean') {
            widgets['map-link-show'] = settings.network.showLinks;
        }
    }

    if (settings.nodes) {
        if (typeof settings.nodes.collapse === 'boolean') {
            widgets['map-collapsing-on'] = settings.nodes.collapse;
        }
        if (typeof settings.nodes.autoExpandSelected === 'boolean') {
            widgets['map-auto-expand-selected'] = settings.nodes.autoExpandSelected;
        }
        if (typeof settings.nodes.transparency === 'number') {
            widgets['map-node-transparency'] = settings.nodes.transparency;
        }
        if (typeof settings.nodes.jitter === 'number') {
            widgets['map-node-jitter'] = settings.nodes.jitter;
        }
        if (settings.nodes.tooltipField) {
            widgets['map-node-tooltip-variable'] = settings.nodes.tooltipField;
        }
        if (typeof settings.nodes.size === 'number') {
            widgets['map-node-size'] = settings.nodes.size;
        }
    }

    if (settings.links) {
        if (typeof settings.links.transparency === 'number') {
            widgets['map-link-transparency'] = settings.links.transparency;
        }
        if (settings.links.tooltipField) {
            widgets['map-link-tooltip-variable'] = settings.links.tooltipField;
        }
    }
}
