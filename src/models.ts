export interface UserSession {
  userId: string;
  email: string;
  createdAt: string;
}

export interface Product {
  id: string;
  sku: string;
  name: string;
  description: string;
  priceCents: number;
  imageKey: string | null;
  availableQuantity: number;
}

export interface CheckoutItem {
  productId: string;
  quantity: number;
}

export interface CheckoutResult {
  orderId: string;
  paymentId: string;
  status: 'committed';
  totalCents: number;
}

export interface SaleRecipient {
  id: string;
  email: string;
  displayName: string;
}
