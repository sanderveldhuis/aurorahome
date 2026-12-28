import express from 'express';
import { glconfig } from 'glidelite/backend';
import {} from "../../../shared/energy.js";
import {} from "../../../shared/types.js";
import {} from "../../workers/presence/types.js";
const groups = (glconfig.groups?.list ?? []);
const presence = glconfig.presence;
const house = {
    version: (glconfig.version ?? 'develop'),
    mainFuse: Number(glconfig.mainFuse ?? 25),
    groups: groups.map(({ id, name, phase, role }) => ({ id, name, phase, role })),
    persons: (presence?.persons ?? []).map(p => p.name)
};
const router = express.Router();
router.get('/house', (_req, res) => {
    res.status(200).json(house);
});
export default router;
