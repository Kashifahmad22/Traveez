import type { ItineraryTemplateDetail } from "@ghar/contracts";
import { Badge } from "@/components/ui/badge";

/** Read-only header of a template: description, tags, destinations, nights, summary and the two lists. */
export function TemplateSummary({ template }: { template: ItineraryTemplateDetail }) {
  return (
    <section aria-labelledby="template-summary-heading" className="space-y-4">
      <h2 id="template-summary-heading" className="sr-only">
        Template details
      </h2>
      <dl className="grid gap-4 text-sm sm:grid-cols-2">
        <div className="space-y-1 sm:col-span-2">
          <dt className="font-medium text-muted-foreground">Description</dt>
          <dd className="whitespace-pre-line text-foreground">{template.description ?? "None"}</dd>
        </div>
        <div className="space-y-1">
          <dt className="font-medium text-muted-foreground">Destinations</dt>
          <dd className="text-foreground">{template.destinations.join(", ") || "None"}</dd>
        </div>
        <div className="space-y-1">
          <dt className="font-medium text-muted-foreground">Nights</dt>
          <dd className="text-foreground">{template.nights}</dd>
        </div>
        <div className="space-y-1">
          <dt className="font-medium text-muted-foreground">Tags</dt>
          <dd className="flex flex-wrap gap-1">
            {template.tags.length === 0 ? (
              <span className="text-foreground">None</span>
            ) : (
              template.tags.map((tag) => (
                <Badge key={tag} tone="info">
                  {tag}
                </Badge>
              ))
            )}
          </dd>
        </div>
        <div className="space-y-1">
          <dt className="font-medium text-muted-foreground">Created by</dt>
          <dd className="text-foreground">{template.createdBy.name}</dd>
        </div>
        <div className="space-y-1 sm:col-span-2">
          <dt className="font-medium text-muted-foreground">Summary</dt>
          <dd className="whitespace-pre-line text-foreground">{template.summary ?? "None"}</dd>
        </div>
      </dl>
      <div className="grid gap-4 sm:grid-cols-2">
        <TextList title="Inclusions" items={template.inclusions} />
        <TextList title="Exclusions" items={template.exclusions} />
      </div>
    </section>
  );
}

function TextList({ title, items }: { title: string; items: readonly string[] }) {
  return (
    <div className="space-y-2">
      <h3 className="text-sm font-medium text-muted-foreground">{title}</h3>
      {items.length === 0 ? (
        <p className="text-sm text-foreground">None listed.</p>
      ) : (
        <ul className="list-inside list-disc space-y-1 text-sm text-foreground">
          {items.map((item, index) => (
            <li key={`${index}:${item}`}>{item}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
