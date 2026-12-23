// Adapted from @deck.gl/geo-layers 9.4.3 (trips-layer), WebGL only.
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors
//
// Kept here because that package installs about 100 others (3D tiles, glTF, H3) for this one class.
// It leans on PathLayer's shader hooks, so compare it with upstream when @deck.gl/layers changes.

import type { DefaultProps, LayerContext } from "@deck.gl/core";
import { PathLayer, type PathLayerProps } from "@deck.gl/layers";

interface TripsProps<DataT> {
  /** Whether the path fades out behind the current time. */
  fadeTrail?: boolean;
  /** How long a point stays visible, in the timestamps' unit. */
  trailLength?: number;
  currentTime?: number;
  /** One timestamp per path point. */
  getTimestamps?: (trip: DataT) => number[];
}

export type TripsLayerProps<DataT> = TripsProps<DataT> & PathLayerProps<DataT>;

const uniformBlock = `\
layout(std140) uniform tripsUniforms {
  bool fadeTrail;
  float trailLength;
  float currentTime;
} trips;
`;

const tripsUniforms = {
  name: "trips",
  vs: uniformBlock,
  fs: uniformBlock,
  uniformTypes: { fadeTrail: "f32", trailLength: "f32", currentTime: "f32" },
} as const;

const shaderInjections = {
  "vs:#decl": `\
in float instanceTimestamps;
in float instanceNextTimestamps;
out float vTime;
`,
  "vs:#main-end": `\
vTime = instanceTimestamps + (instanceNextTimestamps - instanceTimestamps) * vPathPosition.y / vPathLength;
`,
  "fs:#decl": `\
in float vTime;
`,
  // Fades from full at the current time to nothing at the end of the trail
  "fs:DECKGL_FILTER_COLOR": `\
if(vTime > trips.currentTime || (trips.fadeTrail && (vTime < trips.currentTime - trips.trailLength))) {
  discard;
}
if(trips.fadeTrail) {
  color.a *= 1.0 - (trips.currentTime - vTime) / trips.trailLength;
}
`,
};

/** Animated paths with a fading trail, for vehicles moving along transport routes. */
export class TripsLayer<DataT> extends PathLayer<DataT, Required<TripsProps<DataT>>> {
  static override layerName = "TripsLayer";
  static override defaultProps: DefaultProps = {
    fadeTrail: true,
    trailLength: { type: "number", value: 120, min: 0 },
    currentTime: { type: "number", value: 0, min: 0 },
    getTimestamps: { type: "accessor", value: (trip: { timestamps: number[] }) => trip.timestamps },
  };

  override getShaders() {
    const shaders = super.getShaders();
    shaders.inject = shaderInjections;
    shaders.modules = [...shaders.modules, tripsUniforms];
    return shaders;
  }

  override initializeState(_context?: LayerContext) {
    super.initializeState();
    this.getAttributeManager()?.addInstanced({
      timestamps: {
        size: 1,
        accessor: "getTimestamps",
        shaderAttributes: {
          instanceTimestamps: { vertexOffset: 0 },
          instanceNextTimestamps: { vertexOffset: 1 },
        },
      },
    });
  }

  override draw(params: Parameters<PathLayer<DataT>["draw"]>[0]) {
    const { fadeTrail, trailLength, currentTime } = this.props;
    this.state.model?.shaderInputs.setProps({ trips: { fadeTrail, trailLength, currentTime } });
    super.draw(params);
  }
}
