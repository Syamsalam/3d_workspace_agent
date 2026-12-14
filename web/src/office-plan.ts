import asset from './office-art.json' with { type: 'json' };

export const plan=asset.design;
export const drawing=asset.drawing;
export const floorEdition={title:plan.title,artist:asset.authoring.agent,objects:plan.stations.map(station=>station.object)};