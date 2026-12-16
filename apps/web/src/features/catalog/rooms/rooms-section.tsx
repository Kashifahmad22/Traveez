import {
  archiveRoomCategoryRequestSchema,
  type HotelDetail,
  type RoomCategory,
} from "@ghar/contracts";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { ApiErrorView } from "@/components/states/api-error-view";
import { LoadingState } from "@/components/states/loading-state";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ReasonDialog } from "@/features/admin/reason-dialog";
import { hotelRatesApi } from "../api/hotel-rates-api";
import { hotelRatesMutationMessage } from "../messages";
import { catalogKeys } from "../query-keys";
import { BED_TYPE_LABELS, RoomFormDialog } from "./room-form";

type RoomDialog =
  | { kind: "add" }
  | { kind: "edit"; room: RoomCategory }
  | { kind: "archive" | "restore"; room: RoomCategory };

/**
 * Room categories of one hotel (SUP-2). Visible to hotels.view; every change needs hotels.edit, which the
 * hotel's allowedActions reports as `edit`. An archived room keeps its rates for history and takes no new ones.
 */
export function RoomsSection({ hotel, canEdit }: { hotel: HotelDetail; canEdit: boolean }) {
  const queryClient = useQueryClient();
  const [includeArchived, setIncludeArchived] = useState(false);
  const [dialog, setDialog] = useState<RoomDialog | undefined>();
  const [notice, setNotice] = useState<string | undefined>();
  const rooms = useQuery({
    queryKey: catalogKeys.hotelRates.rooms(hotel.id, includeArchived),
    queryFn: ({ signal }) => hotelRatesApi.rooms.list(hotel.id, includeArchived, signal),
  });

  async function refreshAfterWrite(message: string) {
    setDialog(undefined);
    setNotice(message);
    await queryClient.invalidateQueries({ queryKey: catalogKeys.hotelRates.roomsRoot(hotel.id) });
    await queryClient.invalidateQueries({ queryKey: catalogKeys.hotelRates.ratesRoot(hotel.id) });
  }

  return (
    <section aria-labelledby="rooms-heading" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="rooms-heading" className="text-lg font-semibold text-foreground">
          Rooms
        </h2>
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 text-sm text-muted-foreground">
            <input
              type="checkbox"
              checked={includeArchived}
              onChange={(event) => setIncludeArchived(event.target.checked)}
            />
            Show archived
          </label>
          {canEdit ? (
            <Button onClick={() => setDialog({ kind: "add" })}>Add room category</Button>
          ) : null}
        </div>
      </div>
      {notice ? (
        <p role="status" className="text-sm text-success">
          {notice}
        </p>
      ) : null}

      {rooms.isPending ? <LoadingState label="Loading rooms" /> : null}
      {rooms.isError ? (
        <ApiErrorView error={rooms.error} onRetry={() => void rooms.refetch()} />
      ) : null}
      {rooms.isSuccess && rooms.data.items.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {includeArchived ? "No room categories yet." : "No active room categories yet."}
        </p>
      ) : null}
      {rooms.isSuccess && rooms.data.items.length > 0 ? (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[36rem] text-left text-sm">
            <thead className="text-muted-foreground">
              <tr>
                <th scope="col" className="py-2 pr-3 font-medium">
                  Room category
                </th>
                <th scope="col" className="py-2 pr-3 font-medium">
                  Occupancy
                </th>
                <th scope="col" className="py-2 pr-3 font-medium">
                  Bed
                </th>
                <th scope="col" className="py-2 pr-3 font-medium">
                  Status
                </th>
                {canEdit ? (
                  <th scope="col" className="py-2 font-medium">
                    <span className="sr-only">Actions</span>
                  </th>
                ) : null}
              </tr>
            </thead>
            <tbody>
              {rooms.data.items.map((room) => (
                <tr key={room.id} className="border-t border-border align-top">
                  <th scope="row" className="py-2 pr-3 font-medium text-foreground">
                    {room.name}
                    {room.description ? (
                      <p className="text-xs font-normal text-muted-foreground">
                        {room.description}
                      </p>
                    ) : null}
                  </th>
                  <td className="py-2 pr-3">
                    Adults up to {room.maxAdults}, children up to {room.maxChildren}, total{" "}
                    {room.maxOccupancy}
                  </td>
                  <td className="py-2 pr-3">
                    {room.bedType ? BED_TYPE_LABELS[room.bedType] : "Not set"}
                  </td>
                  <td className="py-2 pr-3">
                    {room.archived ? (
                      <Badge tone="danger">Archived</Badge>
                    ) : (
                      <Badge tone="success">Active</Badge>
                    )}
                  </td>
                  {canEdit ? (
                    <td className="py-2 text-right">
                      <div className="flex justify-end gap-2">
                        {room.archived ? null : (
                          <Button
                            aria-label={`Edit ${room.name}`}
                            variant="outline"
                            onClick={() => setDialog({ kind: "edit", room })}
                          >
                            Edit
                          </Button>
                        )}
                        <Button
                          aria-label={`${room.archived ? "Restore" : "Archive"} ${room.name}`}
                          variant="outline"
                          onClick={() =>
                            setDialog({ kind: room.archived ? "restore" : "archive", room })
                          }
                        >
                          {room.archived ? "Restore" : "Archive"}
                        </Button>
                      </div>
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      {dialog?.kind === "add" || dialog?.kind === "edit" ? (
        <RoomFormDialog
          hotelId={hotel.id}
          {...(dialog.kind === "edit" ? { room: dialog.room } : {})}
          onClose={() => setDialog(undefined)}
          onSaved={(message) => void refreshAfterWrite(message)}
        />
      ) : null}
      {dialog?.kind === "archive" || dialog?.kind === "restore" ? (
        <ReasonDialog
          open
          onClose={() => setDialog(undefined)}
          title={`${dialog.kind === "archive" ? "Archive" : "Restore"} room category`}
          description={
            dialog.kind === "archive"
              ? `${dialog.room.name} keeps its rates for history but cannot take new rates or availability changes.`
              : `${dialog.room.name} can take new rates again.`
          }
          confirmLabel={
            dialog.kind === "archive" ? "Archive room category" : "Restore room category"
          }
          reasonSchema={archiveRoomCategoryRequestSchema.shape.reason}
          destructive={dialog.kind === "archive"}
          errorMessage={hotelRatesMutationMessage}
          onConfirm={async (reason) => {
            const { room, kind } = dialog;
            if (kind === "archive") {
              await hotelRatesApi.rooms.archive(room.id, room.version, reason);
              await refreshAfterWrite(`${room.name} archived.`);
            } else {
              await hotelRatesApi.rooms.restore(room.id, room.version, reason);
              await refreshAfterWrite(`${room.name} restored.`);
            }
          }}
        />
      ) : null}
    </section>
  );
}
