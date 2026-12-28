import Room from '@/lib/room.client'

export default function RoomPage() {
  return (
    <>
      <title>Room</title>

      <h1>Room</h1>
      <p className="hint">All the people on this page see the messages at once. Nothing is saved.</p>

      <Room />
    </>
  )
}
