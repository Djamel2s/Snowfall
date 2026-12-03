import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { DesignComponentConflict, type DesignComponentStore } from "../design/components.js";
import { COMPONENT_NAME } from "../llm/system-prompt.js";
import type { RouteKit } from "./kit.js";

const idParams = z.object({ id: z.uuid() });
const inputSchema = z
  .object({
    // Le nom entre dans la consigne du modèle et dans un attribut : forme stricte.
    name: z.string().trim().regex(COMPONENT_NAME),
    // HTML d'un élément de maquette : affiché seulement par le kit, qui le nettoie (cadre isolé).
    html: z.string().trim().min(1).max(20_000),
  })
  .strict();

/** Bibliothèque de composants de maquette : audit sans contenu (ni nom, ni HTML). */
export function registerDesignComponentRoutes(api: FastifyInstance, kit: RouteKit, store: DesignComponentStore) {
  api.get("/design-components", async (request, reply) => {
    const user = kit.principal(request);
    kit.privateResponse(reply);
    const components = await store.list(user);
    return { components: components.map((component) => ({ ...component, canDelete: component.mine || kit.isAdmin(user) })) };
  });

  api.post("/design-components", async (request, reply) => {
    const user = kit.principal(request);
    kit.privateResponse(reply);
    if (!kit.canWrite(user)) return kit.denyWrite(request, reply, user);
    const body = inputSchema.safeParse(request.body);
    if (!body.success) return reply.code(400).send({ error: "Invalid request" });
    try {
      const component = await store.create(user, body.data);
      await kit.record(request, user, { eventType: "design_component.create", targetType: "design_component", targetId: component.id });
      return reply.code(201).send({ component: { ...component, canDelete: true } });
    } catch (error) {
      if (error instanceof DesignComponentConflict) return reply.code(409).send({ error: error.reason === "full" ? "Library full" : "Name taken" });
      throw error;
    }
  });

  api.delete("/design-components/:id", async (request, reply) => {
    const user = kit.principal(request);
    kit.privateResponse(reply);
    if (!kit.canWrite(user)) return kit.denyWrite(request, reply, user);
    const params = idParams.safeParse(request.params);
    if (!params.success) return reply.code(400).send({ error: "Invalid request" });
    if (!(await store.delete(user, params.data.id))) return reply.code(404).send({ error: "Not found" });
    await kit.record(request, user, { eventType: "design_component.delete", targetType: "design_component", targetId: params.data.id });
    return reply.code(204).send();
  });
}
