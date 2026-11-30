// Minimal Web Serial API types (Chrome / Edge desktop).
interface SerialPort {
  open(options: { baudRate: number }): Promise<void>
  close(): Promise<void>
  readonly readable: ReadableStream<Uint8Array> | null
}
interface Serial {
  requestPort(options?: { filters?: { usbVendorId?: number; usbProductId?: number }[] }): Promise<SerialPort>
  getPorts(): Promise<SerialPort[]>
}
interface Navigator { readonly serial: Serial }
