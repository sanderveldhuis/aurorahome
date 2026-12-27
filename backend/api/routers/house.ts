import express from 'express';
import { glconfig } from 'glidelite/backend';
import { type GroupConfig } from '../../../shared/energy.ts';
import { type HouseMsg } from '../../../shared/types.ts';
import { type PresenceConfig } from '../../workers/presence/types.ts';

const groups = (glconfig.groups?.list ?? []) as GroupConfig[];
const presence = glconfig.presence as PresenceConfig | undefined;

const house: HouseMsg = {
  version: (glconfig.version ?? 'develop') as string,
  mainFuse: Number(glconfig.mainFuse ?? 25),
  groups: groups.map(({ id, name, phase, role }) => ({ id, name, phase, role })),
  persons: (presence?.persons ?? []).map(p => p.name)
};

const router = express.Router();

router.get('/house', (_req, res) => {
  res.status(200).json(house);
});

export default router;
