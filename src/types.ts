export interface PaymentGatewayConfig {
  configured: boolean;
  hasMerchantKey?: boolean;
  hasMerchantSalt?: boolean;
  gateway: 'payu';
  env: 'live' | 'test';
  amountInr: number;
  currency: string;
  credentialCheck?: {
    reachable: boolean;
    credentialsMatch: boolean | null;
    reason: string;
  };
  supabaseConfigured?: boolean;
  metaCapiConfigured?: boolean;
  supabaseCheck?: {
    reachable: boolean;
    tableReady: boolean;
    rpcReady: boolean;
    httpStatus: number | null;
  };
  metaCapiCheck?: {
    reachable: boolean;
    tokenValid: boolean;
    httpStatus: number | null;
    pixelIdMatches?: boolean;
    errorCode?: number | null;
    errorType?: string | null;
    errorHint?: string | null;
  };
}

export interface PaidCandidateRecord {
  id: string;
  txnid: string;
  mihpayid: string;
  paymentMode: string;
  bankRefNum?: string | null;
  amountInr: number;
  currency: string;
  name: string;
  email: string;
  phone: string;
  hasLaptop: boolean;
  programTitle: string;
  accessUrl: string;
  paidAt: string;
  eventId?: string;
  verified?: boolean;
  capiStatus?: 'not_sent' | 'claiming' | 'sent' | 'failed';
}
