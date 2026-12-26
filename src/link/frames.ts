/**
 * The frames that travel inside the sealed connection.
 *
 * A frame is its length (4 bytes), its type (1 byte) and its body. The body of a numbered frame
 * begins with its number (4 bytes): numbered frames are kept until the other side has confirmed
 * them, and are sent again after a break.
 */
export const FRAME = {
  /** The first frame of every connection: the version, and the last numbered frame received. */
  hello: 1,
  /** The number of the last numbered frame that arrived. */
  ack: 2,
  ping: 3,
  pong: 4,
  /** The other side ends the conversation. */
  bye: 5,
  /** Numbered: a note of the conversation, as JSON. */
  note: 16,
  /** Numbered: a piece of a file, behind the number of its message (4 bytes). */
  fileData: 17,
} as const

/** Frames of this type and above are numbered, also those that only a later version knows. */
export const FIRST_NUMBERED_TYPE = 16

const LENGTH_BYTES = 4
const TYPE_BYTES = 1
export const NUMBER_BYTES = 4

/** The largest frame either side accepts. A piece of a file is far smaller. */
export const MAX_FRAME_BYTES = 512 * 1024

export interface Frame {
  readonly type: number
  readonly body: Buffer
}

/** The bytes of a frame. */
export function writeFrame(type: number, ...body: readonly Buffer[]): Buffer {
  const bodyBytes = body.reduce((sum, part) => sum + part.length, 0)
  const head = Buffer.alloc(LENGTH_BYTES + TYPE_BYTES)
  head.writeUInt32BE(TYPE_BYTES + bodyBytes, 0)
  head.writeUInt8(type, LENGTH_BYTES)
  return Buffer.concat([head, ...body])
}

/** A number as the four bytes of a frame. */
export function writeNumber(value: number): Buffer {
  const bytes = Buffer.alloc(NUMBER_BYTES)
  bytes.writeUInt32BE(value, 0)
  return bytes
}

/** Cuts a stream of bytes, which arrives in arbitrary pieces, back into frames. */
export class FrameReader {
  private pieces: Buffer[] = []
  private size = 0
  private needed = LENGTH_BYTES

  /** Take the next piece and return the frames it completes. */
  push(piece: Buffer): Frame[] {
    this.pieces.push(piece)
    this.size += piece.length
    const frames: Frame[] = []
    while (this.size >= this.needed) {
      const bytes = this.pieces.length === 1 ? this.pieces[0]! : Buffer.concat(this.pieces)
      this.pieces = [bytes]
      if (this.needed === LENGTH_BYTES) {
        const length = bytes.readUInt32BE(0)
        if (length < TYPE_BYTES || length > MAX_FRAME_BYTES) {
          throw new Error(`a frame of ${length} bytes is not allowed, the largest has ${MAX_FRAME_BYTES}`)
        }
        this.needed = LENGTH_BYTES + length
        continue
      }
      frames.push({
        type: bytes.readUInt8(LENGTH_BYTES),
        body: bytes.subarray(LENGTH_BYTES + TYPE_BYTES, this.needed),
      })
      const rest = bytes.subarray(this.needed)
      this.pieces = [rest]
      this.size = rest.length
      this.needed = LENGTH_BYTES
    }
    return frames
  }
}
