"use client";

import { useState } from "react";
import { Button } from "~/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "~/components/ui/collapsible";
import { Textarea } from "~/components/ui/textarea";
import { JsonViewer } from "~/components/shared/json-viewer";
import type { SelectedCountry } from "~/components/maps/core/IxWorldMap";
import type { EditorFeatureDetails } from "../types/editor-state";

type Properties = Record<string, string | number | boolean | null>;

interface TechnicalDetailsProps {
  nation: SelectedCountry;
  details: EditorFeatureDetails | null;
  properties: Properties | null;
  /** Saves the shape's raw properties; a thrown error is shown under the editor */
  onSaveProperties: (properties: Properties) => Promise<unknown> | void;
}

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="text-footnote flex justify-between gap-3">
      <span className="text-label-secondary">{label}</span>
      <span className="text-label min-w-0 truncate tabular-nums">{value}</span>
    </div>
  );
}

const parseProperties = (text: string): Properties => (text.trim() ? (JSON.parse(text) as Properties) : {});

function describeError(e: Error | SyntaxError | object) {
  if (e instanceof SyntaxError) return "That is not valid JSON";
  return e instanceof Error ? e.message : "Could not save";
}

function PropertiesEditor({ properties, onSave }: { properties: Properties | null; onSave: TechnicalDetailsProps["onSaveProperties"] }) {
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (draft === null) {
    return (
      <div className="space-y-2">
        <JsonViewer data={properties} />
        <Button variant="outline" size="xs" onClick={() => setDraft(JSON.stringify(properties ?? {}, null, 2))}>
          Edit properties
        </Button>
      </div>
    );
  }
  const save = async () => {
    try {
      await onSave(parseProperties(draft));
      setDraft(null);
      setError(null);
    } catch (e) {
      setError(describeError(e as Error));
    }
  };
  return (
    <div className="space-y-2">
      <Textarea
        aria-label="Shape properties"
        rows={8}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        className="font-data text-footnote"
      />
      {error && <p className="text-destructive text-footnote">{error}</p>}
      <div className="flex justify-end gap-2">
        <Button variant="ghost" size="xs" onClick={() => setDraft(null)}>
          Cancel
        </Button>
        <Button size="xs" onClick={() => void save()}>
          Save properties
        </Button>
      </div>
    </div>
  );
}

/** Raw shape data for site admins: ids, centroid, the stored record and the shape's properties. */
export function TechnicalDetails({ nation, details, properties, onSaveProperties }: TechnicalDetailsProps) {
  return (
    <Collapsible>
      <CollapsibleTrigger asChild>
        <Button variant="ghost" className="w-full justify-start">
          Technical details
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent className="space-y-3 px-3 pb-3">
        <div className="space-y-1">
          <Row label="Shape id" value={nation.featureId} />
          <Row label="Nation id" value={nation.countryId ?? "–"} />
          <Row label="Centroid" value={`${nation.centroidLat.toFixed(3)}, ${nation.centroidLng.toFixed(3)}`} />
          <Row label="Fill" value={nation.fillColor} />
          {details?.featureType && <Row label="Record type" value={String(details.featureType)} />}
        </div>
        <PropertiesEditor properties={properties} onSave={onSaveProperties} />
      </CollapsibleContent>
    </Collapsible>
  );
}
