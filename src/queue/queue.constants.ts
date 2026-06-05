/** Name of the BullMQ queue carrying webhook delivery jobs. */
export const DELIVERY_QUEUE = 'webhook-deliveries';

/** Name of the job that performs a single delivery attempt. */
export const DELIVER_JOB = 'deliver';

/** Shape of the payload stored on each delivery job. */
export interface DeliveryJobData {
  deliveryId: string;
}
