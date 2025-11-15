import FamilyTree from './FamilyTree'
import data from './data.json'

export default function App() {
  return (
    <div className="min-h-screen bg-gradient-to-br from-gray-100 via-white to-gray-200">
        <div className="min-h-screen bg-gradient-to-br from-gray-50 via-white to-gray-100">
  <div className="p-1 md:p-1 max-w-8xl mx-auto font-sans">
      <FamilyTree data={data} width={1200} height={1200}/>
      </div>
      </div>
    </div>
  )
}