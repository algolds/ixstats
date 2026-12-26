"use client";

import { Dialog, DialogContent, DialogHeader, DialogTitle } from "~/components/ui/dialog";
import { FacetList, FacetListSection, FacetRow } from "~/components/ui/facet-list";
import { useState } from "react";
import { useNotify } from "~/hooks/useNotify";
import { api } from "~/trpc/react";
import { isBuiltinCharge } from "./builtin-charges";
import { useVexelEditor } from "./VexelEditorProvider";

interface ExportDialogProps {
  onClose: () => void;
}

const PNG_FAILED = "Could not make the PNG";
const SVG_MIME = "image/svg+xml;charset=utf-8";

function download(url: string, filename: string) {
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
}

/** An imported charge's name, author and licence. */
function ChargeCredit({ id }: { id: string }) {
  const { data } = api.heraldry.getChargeById.useQuery({ id });
  return <li>{data ? [data.name, data.author, data.license].filter(Boolean).join(" · ") : id}</li>;
}

export default function ExportDialog({ onClose }: ExportDialogProps) {
  const { composition } = useVexelEditor();
  const notify = useNotify();
  const [exporting, setExporting] = useState(false);

  const getSvgString = (): string | null => {
    const svgElement = document.getElementById("vexel-shield-canvas");
    if (!svgElement) return null;
    return new XMLSerializer().serializeToString(svgElement);
  };

  const handleDownloadSvg = () => {
    const svgString = getSvgString();
    if (!svgString) return;

    const url = URL.createObjectURL(new Blob([svgString], { type: SVG_MIME }));
    download(url, "coat-of-arms.svg");
    URL.revokeObjectURL(url);
  };

  const handleDownloadPng = (size: number) => {
    const svgString = getSvgString();
    if (!svgString) return;

    setExporting(true);

    const url = URL.createObjectURL(new Blob([svgString], { type: SVG_MIME }));
    const img = new Image();

    img.onload = () => {
      try {
        const canvas = document.createElement("canvas");
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext("2d");

        if (ctx) {
          ctx.clearRect(0, 0, size, size);
          ctx.drawImage(img, 0, 0, size, size);
          download(canvas.toDataURL("image/png"), `coat-of-arms-${size}px.png`);
        }
      } catch {
        notify.error(PNG_FAILED);
      } finally {
        URL.revokeObjectURL(url);
        setExporting(false);
      }
    };

    img.onerror = () => {
      notify.error(PNG_FAILED);
      URL.revokeObjectURL(url);
      setExporting(false);
    };

    img.src = url;
  };

  const importedChargeIds = [
    ...new Set((composition.shield.charges ?? []).map((c) => c.chargeId)),
  ].filter((id) => !isBuiltinCharge(id));

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="text-label-secondary text-footnote max-w-md gap-0 p-6">
        <DialogHeader className="border-separator mb-4 border-b pb-4">
          <DialogTitle className="text-body">Export</DialogTitle>
        </DialogHeader>

        <div className="space-y-4">
          <FacetList>
            <FacetListSection aria-label="Formats">
              <FacetRow title="SVG" onClick={handleDownloadSvg} />
              <FacetRow
                title="Small PNG"
                subtitle={<span className="tabular-nums">256 × 256 px</span>}
                disabled={exporting}
                onClick={() => handleDownloadPng(256)}
              />
              <FacetRow
                title="Large PNG"
                subtitle={<span className="tabular-nums">1024 × 1024 px</span>}
                disabled={exporting}
                onClick={() => handleDownloadPng(1024)}
              />
            </FacetListSection>
          </FacetList>

          {importedChargeIds.length > 0 && (
            <div className="rounded-row bg-yellow/15 text-footnote text-yellow-ink p-3 leading-relaxed">
              Keep the credit and licence of these Wikimedia Commons charges when you publish the
              arms:
              <ul className="text-label-secondary text-footnote mt-1 list-disc space-y-0.5 pl-4">
                {importedChargeIds.map((id) => (
                  <ChargeCredit key={id} id={id} />
                ))}
              </ul>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
