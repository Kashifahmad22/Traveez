/**
 * Destination picker (SUP-4-BE, D-087): `GET /destinations/options` under `enquiries.view`, the
 * permission every enquiry and itinerary writer already holds. Active places of the caller's
 * organisation whose name or an alias contains `q` (case-insensitive, wildcards escaped); names that
 * start with `q` come first, then by name. Options carry no aliases, no ids of people and no audit
 * data: id, type, name, path and isDomestic only.
 */
import { Inject, Injectable } from "@nestjs/common";
import type { DestinationOption, DestinationType } from "@ghar/contracts";
import { HOME_COUNTRY } from "@ghar/contracts";
import type { Principal } from "../access/access-core";
import { PrismaService } from "../db/prisma.service";
import { escapeLike, nameOrAliasContains, PATH_FROM, PATH_TEXT } from "./destinations-sql";

interface OptionRow {
  id: string;
  type: DestinationType;
  name: string;
  countryCode: string;
  path: string;
}

@Injectable()
export class DestinationsPickerService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async options(p: Principal, q: { q: string; limit: number }): Promise<DestinationOption[]> {
    const org = p.organizationId;
    const prefix = `${escapeLike(q.q)}%`;
    const rows = await this.prisma.$queryRaw<OptionRow[]>`
      SELECT d."id", d."type", d."name", d."countryCode", ${PATH_TEXT} AS path
        ${PATH_FROM}
       WHERE d."organizationId" = ${org}::uuid
         AND d."archivedAt" IS NULL
         AND ${nameOrAliasContains(q.q)}
       ORDER BY (d."name" ILIKE ${prefix}) DESC, d."name" ASC, d."id" ASC
       LIMIT ${q.limit}`;
    return rows.map((r) => ({
      id: r.id,
      type: r.type,
      name: r.name,
      path: r.path,
      isDomestic: r.countryCode === HOME_COUNTRY,
    }));
  }
}
