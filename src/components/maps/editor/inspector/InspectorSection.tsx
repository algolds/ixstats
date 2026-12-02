"use client";

import { Button } from "~/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "~/components/ui/collapsible";

/** A collapsible section of the inspector, with a hairline above it. */
export function InspectorSection({ title, defaultOpen, children }: {
  title: string;
  defaultOpen?: boolean;
  children: React.ReactNode;
}) {
  return (
    <Collapsible defaultOpen={defaultOpen} className="border-separator border-t">
      <CollapsibleTrigger asChild>
        <Button variant="ghost" className="text-headline w-full justify-start rounded-none px-3">
          {title}
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent className="space-y-3 px-3 pb-3">{children}</CollapsibleContent>
    </Collapsible>
  );
}

