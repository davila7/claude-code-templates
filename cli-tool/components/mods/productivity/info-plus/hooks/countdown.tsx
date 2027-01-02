import type { ClientModule } from 'claude-code'

// How long until a limit resets, to the second. This runs in the app itself and draws its
// own few words alone, so nothing else of the pane is drawn again as it moves on.
// Until the pane knows that its clock runs, it is quiet and says so each second instead.
const Countdown: ClientModule<{ at: number; isQuiet: boolean }, number> = ({ at, isQuiet }, surface) => {
  const { Box, Text } = surface.elements
  const second = () => Math.floor(Date.now() / 1000)
  if (surface.state === undefined) {
    surface.setState(0)
    surface.every(250, () => {
      if (surface.state !== second()) surface.setState(second())
    })
  }
  if (isQuiet) {
    if (surface.state) surface.post('running')
    return <Box />
  }

  const left = Math.floor((at - Date.now()) / 1000)
  const hours = Math.floor(left / 3600)
  // Two digits, so that the words keep their width.
  const text = left < 60 ? `${left}s` : `${hours > 0 ? `${hours}h ` : ''}${Math.floor(left / 60) % 60}m ${String(left % 60).padStart(2, '0')}s`
  return (
    <Text size="caption" dimColor wrap="truncate" tabular>
      {left > 0 ? `Resets in ${text}` : 'Resetting now'}
    </Text>
  )
}

export default Countdown
