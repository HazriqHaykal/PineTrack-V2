// Bahasa Melayu, part 10: semi-automatic per-fruit grading
export const ms10: Record<string, string> = {
  // Levels and defects
  "Clean": "Bersih",
  "Minor scratches": "Calar kecil",
  "Surface scars": "Parut permukaan",
  "Even": "Sekata",
  "Slightly uneven": "Kurang sekata",
  "Bent or lopsided": "Bengkok atau senget",
  "Rot": "Reput",
  "Mould": "Kulat",
  "Insect bite": "Gigitan serangga",
  "Rodent bite": "Gigitan tikus",
  "Soft bruise": "Lebam lembut",
  "Cracks": "Retak",

  // Suggestion reasons
  "under {0} kg": "bawah {0} kg",
  "sunburn over {0}%": "selaran matahari melebihi {0}%",
  "look worse than {0}": "rupa lebih teruk daripada {0}",
  "shape worse than {0}": "bentuk lebih teruk daripada {0}",
  "The grading rules are not complete in Settings, so no grade is suggested. Choose the grade yourself.":
    "Peraturan penggredan dalam Tetapan belum lengkap, jadi tiada gred dicadangkan. Pilih gred sendiri.",
  "No grade fits these measurements under the current rules. Choose the grade yourself.":
    "Tiada gred yang sepadan dengan ukuran ini mengikut peraturan semasa. Pilih gred sendiri.",
  "Rejected: {0}.": "Ditolak: {0}.",
  "Rejected: sunburn over {0}%.": "Ditolak: selaran matahari melebihi {0}%.",
  "Passes every Grade {0} check.": "Lulus semua semakan Gred {0}.",
  "Not {0}: {1}.": "Bukan {0}: {1}.",

  // Grading screen
  "Could not load this batch.": "Kelompok ini tidak dapat dimuatkan.",
  "Could not save. Please try again.": "Tidak dapat disimpan. Sila cuba lagi.",
  "Enter the fruit's weight.": "Masukkan berat buah.",
  "Choose the final grade.": "Pilih gred akhir.",
  "This fruit ({0}) is more than the {1} left to grade in this batch. Check the weight. If the batch's harvested weight was recorded wrongly, correct it first.":
    "Buah ini ({0}) melebihi baki {1} yang belum digred dalam kelompok ini. Semak berat. Jika berat tuaian kelompok direkodkan salah, betulkannya dahulu.",
  "Fruit no. {0} undone.": "Buah no. {0} dibatalkan.",
  "Finish grading this batch? Rejected fruit will be recorded in Waste Management.":
    "Selesaikan penggredan kelompok ini? Buah yang ditolak akan direkodkan dalam Pengurusan Sisa.",
  "Reopen grading? The waste records created when grading was finished will be removed and recreated when it is finished again.":
    "Buka semula penggredan? Rekod sisa yang dibuat semasa penggredan diselesaikan akan dibuang dan dibuat semula apabila ia diselesaikan lagi.",
  "Back to batch": "Kembali ke kelompok",
  "Grade pineapples": "Gred nanas",
  "Worker: {0}": "Pekerja: {0}",
  "Fruit no. {0}": "Buah no. {0}",
  "Grading finished. Rejected fruit has been recorded in Waste Management.":
    "Penggredan selesai. Buah yang ditolak telah direkodkan dalam Pengurusan Sisa.",
  "Reopen grading": "Buka semula penggredan",
  "Weight": "Berat",
  "{0} left to grade of {1} harvested": "Baki {0} untuk digred daripada {1} dituai",
  "Sunburn": "Selaran matahari",
  "{0}% of skin": "{0}% kulit",
  "Half the skin": "Separuh kulit",
  "Look": "Rupa",
  "Shape": "Bentuk",
  "Severe damage": "Kerosakan teruk",
  "Any one of these rejects the fruit.": "Mana-mana satu daripada ini menyebabkan buah ditolak.",
  "Suggested grade": "Gred dicadangkan",
  "Enter the weight to see a suggestion.": "Masukkan berat untuk melihat cadangan.",
  "Final grade (tap to change)": "Gred akhir (ketik untuk tukar)",
  "Save & next": "Simpan & seterusnya",
  "This batch": "Kelompok ini",
  "Undo last": "Batal yang terakhir",
  "{0} fruit": "{0} biji",
  "Graded fruit": "Buah yang telah digred",
  "Finish grading": "Selesaikan penggredan",
  "suggested {0}": "dicadangkan {0}",

  // Settings: grading rules
  "Could not load the grading rules.": "Peraturan penggredan tidak dapat dimuatkan.",
  "Values must be numbers of 0 or more.": "Nilai mestilah nombor 0 atau lebih.",
  "Could not save the grading rules": "Peraturan penggredan tidak dapat disimpan",
  "Fruit Grading Rules": "Peraturan Penggredan Buah",
  "Proposed values - not yet confirmed by the farm": "Nilai cadangan - belum disahkan oleh ladang",
  "Each fruit gets the highest grade whose checks it passes. A weight of 0 means any weight. Leave a value blank and no grade is suggested until it is set.":
    "Setiap buah mendapat gred tertinggi yang semua semakannya lulus. Berat 0 bermaksud apa-apa berat. Biarkan nilai kosong dan tiada gred dicadangkan sehingga ia ditetapkan.",
  "Min weight (kg)": "Berat min. (kg)",
  "Max sunburn (%)": "Selaran maks. (%)",
  "Look at worst": "Rupa paling teruk",
  "Shape at worst": "Bentuk paling teruk",
  "Grade {0} minimum weight": "Berat minimum Gred {0}",
  "Grade {0} maximum sunburn": "Selaran matahari maksimum Gred {0}",
  "Grade {0} look limit": "Had rupa Gred {0}",
  "Grade {0} shape limit": "Had bentuk Gred {0}",
  "More sunburn than Grade D allows, or any of: rot, mould, insect bite, rodent bite, soft bruise, cracks.":
    "Selaran matahari melebihi had Gred D, atau mana-mana: reput, kulat, gigitan serangga, gigitan tikus, lebam lembut, retak.",
  "Some values are blank, so the grading screen suggests no grade until they are set.":
    "Sesetengah nilai kosong, jadi skrin penggredan tidak mencadangkan gred sehingga ia ditetapkan.",
  "These values are confirmed by the farm": "Nilai ini telah disahkan oleh ladang",
  "Last saved by {0}": "Terakhir disimpan oleh {0}",
  "Not saved yet": "Belum disimpan",
  "Save rules": "Simpan peraturan",

  // Batch page, harvest forms and timeline
  "Grade fruit one by one": "Gred buah satu demi satu",
  "Enter kg per grade": "Masukkan kg mengikut gred",
  "Open per-fruit grading": "Buka penggredan setiap buah",
  "Graded fruit by fruit: these totals are added up from the fruit records. Add or undo fruit on the per-fruit grading screen.":
    "Digred buah demi buah: jumlah ini dikira daripada rekod buah. Tambah atau batalkan buah di skrin penggredan setiap buah.",
  "kg": "kg",
  "Graded fruit by fruit: these totals come from the fruit records and cannot be edited here. Use the per-fruit grading screen on the batch page.":
    "Digred buah demi buah: jumlah ini datang daripada rekod buah dan tidak boleh disunting di sini. Gunakan skrin penggredan setiap buah di halaman kelompok.",
  "Not graded yet. Grade the fruit one by one now, or later enter the kg of each grade from the batch's Quality & Grading tab.":
    "Belum digred. Gred buah satu demi satu sekarang, atau kemudian masukkan kg setiap gred dari tab Kualiti & Penggredan kelompok.",
  "Per-fruit Grading Started": "Penggredan Setiap Buah Dimulakan",
  "Per-fruit Grading Finished": "Penggredan Setiap Buah Selesai",
  "Per-fruit Grading Reopened": "Penggredan Setiap Buah Dibuka Semula",

  // Worker New Harvest page: choice of grading method
  "Grading": "Penggredan",
  "Grading method": "Kaedah penggredan",
  "After you submit, the grading screen opens. Weigh and check each pineapple; the system suggests a grade and you confirm it.":
    "Selepas anda hantar, skrin penggredan dibuka. Timbang dan semak setiap biji nanas; sistem mencadangkan gred dan anda mengesahkannya.",
  "Submit and start grading": "Hantar dan mula menggred",
  "Record a batch, then grade it fruit by fruit or by kg per grade": "Rekod kelompok, kemudian gred buah demi buah atau mengikut kg setiap gred",

  // Harvested weight added up from the fruit
  "Added up automatically from the fruit you grade": "Dikira secara automatik daripada buah yang anda gred",
  "Harvested so far: {0}, added up from the graded fruit": "Dituai setakat ini: {0}, dikira daripada buah yang telah digred",
  "New batch": "Kelompok baharu",
  "Back": "Kembali",

  // Simplified one-by-one grading flow
  "Tick the type of damage, or untick Badly damaged.": "Tandakan jenis kerosakan, atau nyahtanda Rosak teruk.",
  "Enter the weight": "Masukkan berat",
  "Tick the type of damage": "Tandakan jenis kerosakan",
  "Save as {0}": "Simpan sebagai {0}",
  "Choose a grade": "Pilih gred",
  "Finish": "Selesai",
  "{0} left": "baki {0}",
  "Badly damaged": "Rosak teruk",
  "Suggested {0}": "Cadangan {0}",
  "Final grade": "Gred akhir",
  "Reject": "Tolak",
  "Change grade": "Tukar gred",
  "More details": "Butiran lanjut",
  "Start grading": "Mula menggred",
  "No total weight needed: it is added up from the fruit you grade.": "Jumlah berat tidak diperlukan: ia dikira daripada buah yang anda gred.",
  "Enter where and when, then grade the fruit one by one": "Masukkan lokasi dan tarikh, kemudian gred buah satu demi satu",
  "Sum of the graded fruit": "Jumlah buah yang telah digred",
  "Legacy record graded as a single Grade {0}.": "Rekod lama digred sebagai satu Gred {0}.",
  "Not graded yet.": "Belum digred.",
  "Grades are recorded fruit by fruit on the batch's grading screen and cannot be edited here.":
    "Gred direkodkan buah demi buah di skrin penggredan kelompok dan tidak boleh disunting di sini.",
  "Fruit spoiled or rejected after grading is deducted from the graded quantities.":
    "Buah yang rosak atau ditolak selepas penggredan ditolak daripada kuantiti yang telah digred.",
  "Recorded as kg per grade before one-by-one grading was introduced. Shown as recorded.":
    "Direkodkan sebagai kg setiap gred sebelum penggredan satu demi satu diperkenalkan. Dipaparkan seperti yang direkodkan.",

  // My Tasks (My Schedule merged in)
  "No completed tasks yet": "Belum ada tugasan yang selesai",
  // Worker UI refresh (newuiworker mock)
  "New harvest": "Tuaian baharu",
  "Collections": "Kutipan",
  "Mark as completed": "Tandakan selesai",
  "1 task to do": "1 tugasan perlu dibuat",
  "{0} tasks to do": "{0} tugasan perlu dibuat",
  "My tasks": "Tugasan saya",
  // Log waste (logwasteui mock)
  "Log another": "Rekod lagi",
  "What type?": "Jenis apa?",
  "How much?": "Berapa banyak?",
  "Not sure": "Tidak pasti",
  "Add batch or notes": "Tambah kelompok atau catatan",
  "Save waste record": "Simpan rekod sisa",
  // Collections and deliveries (transportui mock)
  "Start delivery": "Mula penghantaran",
  "Mark delivered": "Tandakan dihantar",
  "Tomorrow": "Esok",
  "Collections and deliveries": "Kutipan dan penghantaran",
  "Which records": "Rekod yang mana",
  "To do": "Perlu dibuat",
  "Nothing left to do": "Tiada lagi yang perlu dibuat",
  "Nothing completed yet": "Belum ada yang selesai",
  "{0}: view full details": "{0}: lihat butiran penuh",
  "Buyer pickup": "Ambilan pembeli",
  "Farm delivery": "Penghantaran ladang",
  // Worker pages aligned to the green-header style
  "My records": "Rekod saya",
  "{0} kg harvested · {1} kg waste logged": "{0} kg dituai · {1} kg sisa direkodkan",
  // Short page descriptions under worker page titles
  "Grade the fruit one by one": "Gred buah satu demi satu",
  "Your harvests and waste": "Tuaian dan sisa anda",
  "Your account and progress": "Akaun dan pencapaian anda",
  "Buyer pickups and farm deliveries": "Ambilan pembeli dan penghantaran ladang",
  "Saved to your records": "Disimpan dalam rekod anda",
  "Fruit that cannot be sold or used": "Buah yang tidak boleh dijual atau digunakan",
  "Nursery stock and planting": "Stok tapak semaian dan penanaman",
  // Log waste: type Other
  "Say what the other waste is.": "Nyatakan apakah sisa lain itu.",
  "What is it?": "Apakah itu?",
  "e.g. leaves, sacks, packaging": "cth. daun, guni, pembungkusan",
  // Admin high-priority alert pop-up
  "Spoilage rate is above target": "Kadar kerosakan melebihi sasaran",
  "Spoilage is {0}% of harvested weight; target {1}%.": "Kerosakan ialah {0}% daripada berat tuaian; sasaran {1}%.",
  "Rejection rate is above target": "Kadar penolakan melebihi sasaran",
  "{0}% of harvested weight was rejected; target {1}%.": "{0}% daripada berat tuaian ditolak; sasaran {1}%.",
  "1 delivery overdue": "1 penghantaran lewat",
  "{0} deliveries overdue": "{0} penghantaran lewat",
  "Past the scheduled date and not marked delivered.": "Melepasi tarikh yang dijadualkan dan belum ditanda dihantar.",
  "1 buyer collection overdue": "1 ambilan pembeli lewat",
  "{0} buyer collections overdue": "{0} ambilan pembeli lewat",
  "Past the collection date and not confirmed as collected.": "Melepasi tarikh ambilan dan belum disahkan diambil.",
  "Could not dismiss the alert. Please try again.": "Tidak dapat mengetepikan amaran. Sila cuba lagi.",
  "Needs attention": "Perlu perhatian",
  "High-priority post-harvest alerts": "Amaran lepas tuai keutamaan tinggi",
  "See all {0} in PineTrack Agent": "Lihat kesemua {0} dalam PineTrack Agent",
  "Dismissing…": "Mengetepikan…",
  "Dismiss": "Ketepikan",
}
