// Shared with the mobile app and the e2e clients: the header every call carries (see Contract in the proto).
import { Contract } from './gen/banda/v1/banda_pb.js';

export const contract = ['Banda-Contract', String(Contract.CURRENT)] as const;
