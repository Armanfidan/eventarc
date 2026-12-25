import sharp from "sharp";
import type { FastifyInstance } from "fastify";
import type { PoolClient } from "pg";
import type { Database } from "../../../packages/db/src";
import { fail } from "./auth";
import { transaction } from "./team";

export const imageInput = { type: "string", maxLength: 800023 };
const key = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
export async function jpeg(data: string, limit: number) {
  if (!/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(data))
    fail(400, "Choose a valid photo");
  const bytes = Buffer.from(data.slice(23), "base64");
  if (
    bytes.length < 32 ||
    bytes.length > limit ||
    bytes.readUInt16BE(0) !== 0xffd8 ||
    bytes.readUInt16BE(bytes.length - 2) !== 0xffd9
  )
    fail(400, "Invalid image or file too large");
  try {
    const image = sharp(bytes, { limitInputPixels: 12000000, failOn: "warning" });
    const info = await image.metadata();
    if (info.format !== "jpeg" || (info.pages ?? 1) > 1) throw Error();
    const size = limit === 150000 ? 512 : 2048;
    const output = await image
      .rotate()
      .resize(size, size, { fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 85 })
      .toBuffer();
    if (output.length > limit) throw Error();
    return output;
  } catch {
    return fail(400, "Invalid image or file too large");
  }
}
// Accept a previously saved workspace cover or a new browser-encoded JPEG.
export async function saveCover(c: PoolClient, org: string, data?: string): Promise<string | null> {
  if (!data || /^[0-5]$/.test(data)) return null;
  if (key.test(data)) {
    if (
      !(await c.query("select id from event_images where id=$1 and org=$2", [data, org])).rowCount
    )
      fail(400, "Unknown workspace cover");
    return data;
  }
  return (
    await c.query("insert into event_images(org,jpeg) values($1,$2) returning id", [
      org,
      await jpeg(data, 600000),
    ])
  ).rows[0].id;
}
type Profile = { name: string; username: string; email: string; details: string; photo?: string };
export function profiles(app: FastifyInstance, db: Database) {
  app.get<{ Params: { id: string } }>("/api/v1/images/:id", async (req, res) => {
    const { id } = req.params;
    if (!key.test(id)) fail(404, "Image unavailable");
    const image = await db.$client.query(
      `select jpeg from event_images i join memberships m on i.org=m.org where i.id=$1 and m.actor=$2
 union all select photo from user_profiles where actor=$2 and photo_id=$1`,
      [id, req.actor.id],
    );
    if (!image.rows[0]?.jpeg) fail(404, "Image unavailable");
    return res
      .type("image/jpeg")
      .header("x-content-type-options", "nosniff")
      .send(image.rows[0].jpeg);
  });
  app.post<{ Body: Profile }>(
    "/api/v1/profile",
    {
      schema: {
        body: {
          type: "object",
          additionalProperties: false,
          required: ["name", "username", "email", "details"],
          properties: {
            name: { type: "string", pattern: "\\S", maxLength: 100 },
            username: { type: "string", pattern: "^[A-Za-z0-9_.-]{1,50}$" },
            email: { type: "string", format: "email", maxLength: 254 },
            details: { type: "string", maxLength: 2000 },
            photo: { type: "string", maxLength: 200023 },
          },
        },
      },
    },
    (req) =>
      transaction(db, async (c) => {
        const { username, name, details, photo } = req.body;
        const email = req.body.email.toLowerCase(),
          id = req.actor.id;
        if (
          (await c.query("select from users where id<>$1 and lower(email)=$2", [id, email]))
            .rowCount
        )
          fail(409, "Email is already in use");
        await c.query("update users set name=$2 where id=$1", [id, name.trim()]);
        await c.query(
          `insert into user_profiles(actor,username,contact,details) values($1,$2,$3,$4)
 on conflict(actor) do update set username=excluded.username,contact=excluded.contact,details=excluded.details`,
          [id, username, email, details.trim()],
        );
        if (photo !== undefined)
          await c.query(
            "update user_profiles set photo=$2,photo_id=case when $2::bytea is null then null else gen_random_uuid() end where actor=$1",
            [id, photo ? await jpeg(photo, 150000) : null],
          );
        return { ok: true };
      }),
  );
}
