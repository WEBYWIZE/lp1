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
}
